/**
 * FunASR 实时识别（WebSocket）
 *
 * 协议参考 livetalking-client 的 utils/funasr/funasrrecognizer.js：
 * 连接 ws(s)://host:port 后先发送初始配置，随后发送二进制 PCM。
 * 响应 mode 为 online / 2pass-online 时是中间结果；offline / 2pass-offline 时是句子结果。
 */

import type { AsrConfig, AsrEvents, AsrSession, AsrTestResult } from './types'
import { errorText } from './types'
import { WebRecorder } from './recorder'

type FunasrConfig = Extract<AsrConfig, { engine: 'funasr' }>

function guid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export class FunasrSession implements AsrSession {
  readonly engine = 'funasr' as const
  private socket: WebSocket | null = null
  private recorder: WebRecorder | null = null
  private ready = false
  private stopped = false
  /** 当前句子的在线增量文本，拼起来就是「整句当前文本」 */
  private interim = ''
  /** 是否处于一句话的中途（已收到在线结果、还没收到离线结果） */
  private sentenceActive = false

  constructor(
    private cfg: FunasrConfig,
    private events: AsrEvents,
  ) {}

  start() {
    this.stopped = false
    this.interim = ''
    this.sentenceActive = false
    const protocol = this.cfg.ssl ? 'wss' : 'ws'
    const url = `${protocol}://${this.cfg.host}:${this.cfg.port}`

    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch (e) {
      this.events.onError?.(`无法连接 FunASR：${errorText(e)}`)
      return
    }
    this.socket = socket
    socket.binaryType = 'arraybuffer'

    socket.onopen = () => {
      if (this.stopped) return
      const init: Record<string, unknown> = {
        mode: this.cfg.mode,
        wav_name: `livechat_${Date.now()}`,
        is_speaking: true,
        wav_format: 'pcm',
        audio_fs: 16000,
        itn: true,
      }
      if (this.cfg.mode === '2pass' || this.cfg.mode === 'online') {
        init.chunk_size = [5, 10, 5]
      }
      if (this.cfg.hotwords) init.hotwords = this.cfg.hotwords
      socket.send(JSON.stringify(init))
      this.ready = true
      this.events.onReady?.()
    }

    socket.onmessage = (event) => {
      if (this.stopped) return
      let response: any
      try {
        response = JSON.parse(event.data as string)
      } catch {
        return
      }
      if (response.code && response.code !== 0) {
        this.fail(response)
        return
      }
      const text: string | undefined = response.text
      if (!text) return

      // 在线结果是逐块增量（「大家」+「好」），离线结果才是一整句；
      // 同一句话可能被多次离线修正，只认第一次，避免重复送进对话。
      const mode: string = response.mode || ''
      if (mode === '2pass-online' || mode === 'online') {
        this.sentenceActive = true
        this.interim += text
        this.events.onInterim?.(this.interim)
      } else if (mode === '2pass-offline' || mode === 'offline') {
        if (mode === '2pass-offline' && !this.sentenceActive) return
        this.sentenceActive = false
        this.interim = ''
        const finalText = text.trim()
        if (finalText) this.events.onSentenceEnd?.(finalText)
      }
    }

    socket.onerror = () => {
      if (!this.stopped) this.events.onError?.('FunASR 连接错误')
    }

    socket.onclose = () => {
      this.ready = false
      this.recorder?.stop()
      this.recorder = null
      if (!this.stopped) this.events.onError?.('FunASR 连接意外关闭')
      this.events.onClose?.()
    }

    this.recorder = new WebRecorder({
      echoCancellation: this.cfg.echoCancellation,
      onData: (chunk) => {
        if (this.ready && socket.readyState === WebSocket.OPEN) {
          socket.send(chunk)
        }
      },
      onError: (err) => {
        this.events.onError?.(`麦克风不可用：${errorText(err)}`)
        this.stop()
      },
    })
    void this.recorder.start()
  }

  private fail(err: unknown) {
    this.events.onError?.(`FunASR 识别失败：${errorText(err)}`)
    this.stop()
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
          socket.send(JSON.stringify({ is_speaking: false }))
        }
        socket.close()
      } catch {
        // ignore
      }
    }
  }
}

export function createFunasr(cfg: FunasrConfig, events: AsrEvents): AsrSession {
  return new FunasrSession(cfg, events)
}

/** 连接测试：只确认 ws 服务可连并发送一帧识别配置，不录音 */
export function testFunasr(cfg: FunasrConfig): Promise<AsrTestResult> {
  const started = Date.now()
  const url = `${cfg.ssl ? 'wss' : 'ws'}://${cfg.host}:${cfg.port}`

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
      resolve({ ok: false, message: `无法连接 ${url}：${errorText(e)}` })
      return
    }

    timer = setTimeout(() => finish(false, `连接超时（${url}）`), 8000)

    socket.onopen = () => {
      // 发一帧与正式会话一致的配置，确认对面接受 FunASR 协议
      try {
        socket.send(
          JSON.stringify({
            mode: cfg.mode,
            wav_name: `livechat_test_${Date.now()}`,
            is_speaking: true,
            wav_format: 'pcm',
            audio_fs: 16000,
            itn: true,
            ...(cfg.mode === '2pass' || cfg.mode === 'online' ? { chunk_size: [5, 10, 5] } : {}),
            ...(cfg.hotwords ? { hotwords: cfg.hotwords } : {}),
          }),
        )
        socket.send(JSON.stringify({ is_speaking: false }))
      } catch {
        // 发送失败不影响「地址可达」这一结论
      }
      finish(true, `连接成功：${url}`)
    }
    socket.onerror = () =>
      finish(false, `无法连接 ${url}，请确认 FunASR 已启动且端口可访问`)
    socket.onclose = () => {
      if (!settled) finish(false, `连接被服务器关闭（${url}）`)
    }
  })
}

export { guid as makeRequestId }
