/**
 * 腾讯云实时语音识别（WebSocket）
 *
 * 协议参考 livetalking-client 的 utils/tencentasr/speechrecognizer.js。
 * 与原实现的差异：
 *   - 密钥来自系统配置，不再硬编码；
 *   - 签名使用 Web Crypto 的 HMAC-SHA1，去掉 crypto-js；
 *   - server_time 请求失败时回退本地时间（原实现会一直等待）。
 */

import type { AsrConfig, AsrEvents, AsrSession, AsrTestResult } from './types'
import { errorText } from './types'
import { WebRecorder } from './recorder'

type TencentConfig = Extract<AsrConfig, { engine: 'tencent' }>

function guid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

async function hmacSha1Base64(message: string, key: string): Promise<string> {
  const enc = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message))
  const bytes = new Uint8Array(sig)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

async function getServerTime(): Promise<number> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3000)
    const resp = await fetch('https://asr.cloud.tencent.com/server_time', {
      mode: 'cors',
      signal: controller.signal,
    })
    clearTimeout(timer)
    const text = (await resp.text()).trim()
    const value = Number.parseInt(text, 10)
    if (Number.isFinite(value) && value > 0) return value
  } catch {
    // 忽略，回退本地时间
  }
  return Math.round(Date.now() / 1000)
}

/** 构造签名原文与完整 wss 地址 */
export async function buildTencentUrl(cfg: TencentConfig): Promise<string> {
  const now = Math.round(Date.now() / 1000)
  const timestamp = await getServerTime()
  const params: Record<string, string | number> = {
    secretid: cfg.secretId,
    engine_model_type: cfg.engineModel || '16k_zh',
    timestamp,
    expired: now + 24 * 60 * 60,
    nonce: Math.round(now / 100000),
    voice_id: guid(),
    voice_format: 1,
    needvad: 1,
  }
  const keys = Object.keys(params).sort()
  const query = keys.map((k) => `${k}=${params[k]}`).join('&')
  const signStr = `asr.cloud.tencent.com/asr/v2/${cfg.appId}?${query}`
  const signature = await hmacSha1Base64(signStr, cfg.secretKey)
  return `wss://${signStr}&signature=${encodeURIComponent(signature)}`
}

export class TencentSession implements AsrSession {
  readonly engine = 'tencent' as const
  private socket: WebSocket | null = null
  private recorder: WebRecorder | null = null
  private ready = false
  private stopped = false
  private sentence = ''

  constructor(
    private cfg: TencentConfig,
    private events: AsrEvents,
  ) {}

  start() {
    this.stopped = false
    if (!this.cfg.appId || !this.cfg.secretId || !this.cfg.secretKey) {
      this.events.onError?.('请先在系统配置中填写腾讯云 AppID / SecretID / SecretKey')
      return
    }
    void this.connect()
  }

  private async connect() {
    let url: string
    try {
      url = await buildTencentUrl(this.cfg)
    } catch (e) {
      this.events.onError?.(`腾讯云签名失败：${errorText(e)}`)
      return
    }
    if (this.stopped) return

    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch (e) {
      this.events.onError?.(`无法连接腾讯云 ASR：${errorText(e)}`)
      return
    }
    this.socket = socket
    socket.binaryType = 'arraybuffer'

    socket.onmessage = (event) => {
      if (this.stopped) return
      let response: any
      try {
        response = JSON.parse(event.data as string)
      } catch {
        return
      }

      if (!this.ready) {
        if (response.code === 0) {
          this.ready = true
          this.events.onReady?.()
        } else {
          this.events.onError?.(`腾讯云 ASR 鉴权失败：${response.message || response.code}`)
          this.stop()
        }
        return
      }

      if (response.code && response.code !== 0) {
        this.events.onError?.(`腾讯云 ASR 错误：${response.message || response.code}`)
        this.stop()
        return
      }

      const result = response.result
      if (!result) return
      const part: string = result.voice_text_str || ''
      const sliceType: number = result.slice_type

      // 腾讯云的 voice_text_str 是「当前这句话到目前为止的文本」（文档示例：
      // slice_type=0 返回「实时」，slice_type=2 返回「实时语音识别」），
      // 所以这里要整体替换，不能累加，否则中间结果和最终文本都会重复。
      if (sliceType === 0) {
        this.sentence = part
        if (part) this.events.onInterim?.(this.sentence)
      } else if (sliceType === 1) {
        this.sentence = part
        if (this.sentence) this.events.onInterim?.(this.sentence)
      } else if (sliceType === 2) {
        this.sentence = part
        const finalText = this.sentence.trim()
        this.sentence = ''
        if (finalText) this.events.onSentenceEnd?.(finalText)
      }
    }

    socket.onerror = () => {
      if (!this.stopped) this.events.onError?.('腾讯云 ASR 连接错误')
    }

    socket.onclose = () => {
      this.ready = false
      this.recorder?.stop()
      this.recorder = null
      if (!this.stopped) this.events.onError?.('腾讯云 ASR 连接意外关闭')
      this.events.onClose?.()
    }

    this.recorder = new WebRecorder({
      echoCancellation: this.cfg.echoCancellation,
      onData: (chunk) => {
        if (this.ready && socket.readyState === WebSocket.OPEN) socket.send(chunk)
      },
      onError: (err) => {
        this.events.onError?.(`麦克风不可用：${errorText(err)}`)
        this.stop()
      },
    })
    void this.recorder.start()
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    this.ready = false
    void this.recorder?.stop()
    this.recorder = null
    const socket = this.socket
    this.socket = null
    if (socket) {
      try {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'end' }))
        }
        socket.close()
      } catch {
        // ignore
      }
    }
  }
}

export function createTencent(cfg: TencentConfig, events: AsrEvents): AsrSession {
  return new TencentSession(cfg, events)
}

/** 连接测试：完成签名并等待服务端的第一条消息，返回鉴权结果 */
export async function testTencent(cfg: TencentConfig): Promise<AsrTestResult> {
  const started = Date.now()
  if (!cfg.appId || !cfg.secretId || !cfg.secretKey) {
    return { ok: false, message: '请先填写腾讯云 AppID / SecretID / SecretKey' }
  }

  let url: string
  try {
    url = await buildTencentUrl(cfg)
  } catch (e) {
    return { ok: false, message: `签名失败：${errorText(e)}` }
  }

  return new Promise((resolve) => {
    let socket: WebSocket
    let timer: ReturnType<typeof setTimeout> | null = null
    let settled = false
    const finish = (ok: boolean, message: string) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        socket?.close()
      } catch {
        // ignore
      }
      resolve({ ok, message, latency_ms: Date.now() - started })
    }

    try {
      socket = new WebSocket(url)
    } catch (e) {
      resolve({ ok: false, message: `无法连接腾讯云 ASR：${errorText(e)}` })
      return
    }

    timer = setTimeout(() => finish(false, '连接腾讯云 ASR 超时'), 10000)

    socket.onmessage = (event) => {
      let response: any
      try {
        response = JSON.parse(event.data as string)
      } catch {
        return
      }
      // 连上后服务端会先回一条鉴权结果
      if (response.code === 0) finish(true, '鉴权成功，腾讯云 ASR 可用')
      else finish(false, `鉴权失败：${response.message || response.code}`)
    }
    socket.onerror = () => finish(false, '连接腾讯云 ASR 失败（网络或跨域限制）')
    socket.onclose = () => {
      if (!settled) finish(false, '连接被服务器关闭')
    }
  })
}
