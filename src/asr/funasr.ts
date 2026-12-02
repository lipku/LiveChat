/**
 * FunASR 实时识别（WebSocket）
 *
 * 协议参考 livetalking-client 的 utils/funasr/funasrrecognizer.js：
 * 连接 ws(s)://host:port 后先发送初始配置，随后发送二进制 PCM。
 * 响应 mode 为 online / 2pass-online 时是中间结果；offline / 2pass-offline 时是句子结果。
 */

import type { AsrConfig, AsrEvents, AsrSession } from './types'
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
  private lastFinalText = ''

  constructor(
    private cfg: FunasrConfig,
    private events: AsrEvents,
  ) {}

  start() {
    this.stopped = false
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

      const mode: string = response.mode || ''
      if (mode === '2pass-online' || mode === 'online') {
        this.events.onInterim?.(text)
      } else if (mode === '2pass-offline' || mode === 'offline') {
        if (text !== this.lastFinalText) {
          this.lastFinalText = text
          this.events.onSentenceEnd?.(text)
        }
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

export { guid as makeRequestId }
