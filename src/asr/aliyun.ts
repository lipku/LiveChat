/**
 * 阿里云百炼 Fun-ASR 实时识别（WebSocket）
 *
 * 协议参考 livetalking-client 的 utils/aliyunasr/aliyunasrrecognizer.js。
 * 浏览器原生 WebSocket 不能带 Authorization 头，API Key 通过查询参数传递。
 */

import type { AsrConfig, AsrEvents, AsrSession } from './types'
import { errorText } from './types'
import { WebRecorder } from './recorder'

type AliyunConfig = Extract<AsrConfig, { engine: 'aliyun' }>

function guid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

const BASE_URL = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference'

export class AliyunSession implements AsrSession {
  readonly engine = 'aliyun' as const
  private socket: WebSocket | null = null
  private recorder: WebRecorder | null = null
  private ready = false
  private stopped = false
  private taskId = ''
  private sentence = ''

  constructor(
    private cfg: AliyunConfig,
    private events: AsrEvents,
  ) {}

  private buildUrl(): string {
    const params = new URLSearchParams()
    if (this.cfg.apiKey) params.set('api_key', this.cfg.apiKey)
    if (this.cfg.workspaceId) params.set('workspace_id', this.cfg.workspaceId)
    const query = params.toString()
    return query ? `${BASE_URL}?${query}` : BASE_URL
  }

  start() {
    this.stopped = false
    this.sentence = ''
    if (!this.cfg.apiKey) {
      this.events.onError?.('请先在系统配置中填写阿里云 DashScope API Key')
      return
    }

    this.taskId = guid()
    let socket: WebSocket
    try {
      socket = new WebSocket(this.buildUrl())
    } catch (e) {
      this.events.onError?.(`无法连接阿里云 ASR：${errorText(e)}`)
      return
    }
    this.socket = socket
    socket.binaryType = 'arraybuffer'

    socket.onopen = () => {
      if (this.stopped) return
      socket.send(
        JSON.stringify({
          header: { action: 'run-task', task_id: this.taskId, streaming: 'duplex' },
          payload: {
            task_group: 'audio',
            task: 'asr',
            function: 'recognition',
            model: this.cfg.model || 'fun-asr-realtime',
            parameters: {
              format: 'pcm',
              sample_rate: 16000,
              ...(this.cfg.workspaceId ? { workspace_id: this.cfg.workspaceId } : {}),
            },
            input: {},
          },
        }),
      )
    }

    socket.onmessage = (event) => {
      if (this.stopped) return
      let response: any
      try {
        response = JSON.parse(event.data as string)
      } catch {
        return
      }
      const eventName: string = response.header?.event || ''
      switch (eventName) {
        case 'task-started':
          this.ready = true
          this.events.onReady?.()
          break
        case 'result-generated': {
          const sentence = response.payload?.output?.sentence
          if (!sentence || sentence.heartbeat) break
          const text: string = sentence.text || ''
          if (sentence.sentence_end) {
            const finalText = text.trim()
            this.sentence = ''
            if (finalText) this.events.onSentenceEnd?.(finalText)
          } else {
            this.sentence = text
            if (text) this.events.onInterim?.(text)
          }
          break
        }
        case 'task-finished':
          this.ready = false
          this.events.onClose?.()
          break
        case 'task-failed':
          this.events.onError?.(
            `阿里云 ASR 失败：${response.header?.error_message || response.header?.error_code || '未知错误'}`,
          )
          this.stop()
          break
        default:
          break
      }
    }

    socket.onerror = () => {
      if (!this.stopped) this.events.onError?.('阿里云 ASR 连接错误')
    }

    socket.onclose = () => {
      this.ready = false
      this.recorder?.stop()
      this.recorder = null
      if (!this.stopped) this.events.onError?.('阿里云 ASR 连接意外关闭')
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
          socket.send(
            JSON.stringify({
              header: { action: 'finish-task', task_id: this.taskId, streaming: 'duplex' },
              payload: { input: {} },
            }),
          )
        }
        socket.close()
      } catch {
        // ignore
      }
    }
  }
}

export function createAliyun(cfg: AliyunConfig, events: AsrEvents): AsrSession {
  return new AliyunSession(cfg, events)
}
