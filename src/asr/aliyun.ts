/**
 * 阿里云百炼 Fun-ASR 实时识别（WebSocket）
 *
 * 协议参考 livetalking-client 的 utils/aliyunasr/aliyunasrrecognizer.js。
 * 浏览器原生 WebSocket 不能带 Authorization 头，API Key 通过查询参数传递。
 */

import type { AsrConfig, AsrEvents, AsrSession, AsrTestResult } from './types'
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

/** 兼容模式接口：支持跨域，可用同一把 Key 判断密钥是否有效 */
const API_KEY_CHECK_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/models'

function buildAliyunUrl(cfg: AliyunConfig): string {
  const params = new URLSearchParams()
  if (cfg.apiKey) params.set('api_key', cfg.apiKey)
  if (cfg.workspaceId) params.set('workspace_id', cfg.workspaceId)
  const query = params.toString()
  return query ? `${BASE_URL}?${query}` : BASE_URL
}

function runTaskMessage(cfg: AliyunConfig, taskId: string) {
  return {
    header: { action: 'run-task', task_id: taskId, streaming: 'duplex' },
    payload: {
      task_group: 'audio',
      task: 'asr',
      function: 'recognition',
      model: cfg.model || 'fun-asr-realtime',
      parameters: {
        format: 'pcm',
        sample_rate: 16000,
        ...(cfg.workspaceId ? { workspace_id: cfg.workspaceId } : {}),
      },
      input: {},
    },
  }
}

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
      socket = new WebSocket(buildAliyunUrl(this.cfg))
    } catch (e) {
      this.events.onError?.(`无法连接阿里云 ASR：${errorText(e)}`)
      return
    }
    this.socket = socket
    socket.binaryType = 'arraybuffer'

    socket.onopen = () => {
      if (this.stopped) return
      socket.send(JSON.stringify(runTaskMessage(this.cfg, this.taskId)))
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
      // Key 不对时服务端在握手阶段就返回 401，JS 拿不到原因，只能提示去测一次
      if (!this.stopped) {
        this.events.onError?.(
          '阿里云 ASR 连接失败：请检查 API Key 是否有效（可在「系统配置 → 语音识别」测试连接）',
        )
      }
    }

    socket.onclose = () => {
      this.ready = false
      this.recorder?.stop()
      this.recorder = null
      if (!this.stopped) {
        this.events.onError?.('阿里云 ASR 连接意外关闭：请检查 API Key、网络或跨域限制')
      }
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

/**
 * API Key 预检。
 *
 * DashScope 的 ASR WebSocket 在 Key 不对时直接以 HTTP 401 拒绝握手，而该响应
 * 不带 CORS 头，浏览器 JS 只能看到 onerror/onclose、拿不到原因。兼容模式接口
 * 允许跨域且会返回可读的 401 说明，所以先用它判断 Key 本身是否可用。
 *
 * 返回 null 表示「判断不了」（网络不可达等），交由 WebSocket 测试下结论。
 */
async function checkAliyunApiKey(apiKey: string): Promise<{ ok: boolean; message: string } | null> {
  try {
    const resp = await fetch(API_KEY_CHECK_URL, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    if (resp.ok) return { ok: true, message: '' }
    if (resp.status === 401 || resp.status === 403) {
      let detail = ''
      try {
        const data: any = await resp.json()
        detail = data?.error?.message || data?.message || ''
      } catch {
        // 响应不是 JSON 时用状态码兜底
      }
      return { ok: false, message: detail || `HTTP ${resp.status}` }
    }
    return null
  } catch {
    return null
  }
}

/** 连接测试：先验 API Key，再发起 run-task 并等待 task-started，不录音 */
export async function testAliyun(cfg: AliyunConfig): Promise<AsrTestResult> {
  const started = Date.now()
  if (!cfg.apiKey) {
    return { ok: false, message: '请先填写阿里云 DashScope API Key' }
  }

  const keyCheck = await checkAliyunApiKey(cfg.apiKey)
  if (keyCheck && !keyCheck.ok) {
    return { ok: false, message: `API Key 无效：${keyCheck.message}`, latency_ms: Date.now() - started }
  }

  const taskId = guid()
  const model = cfg.model || 'fun-asr-realtime'
  // 握手失败时按预检结果给出准确的原因，别一律推给「网络/跨域」
  const handshakeHint = keyCheck?.ok
    ? 'API Key 校验通过，但 WebSocket 握手被拒绝：请确认已开通实时语音识别、账号未欠费'
    : 'API Key 无效、服务未开通，或网络/跨域限制'

  return new Promise((resolve) => {
    let socket: WebSocket
    let timer: ReturnType<typeof setTimeout> | null = null
    let settled = false
    const finish = (ok: boolean, message: string) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              header: { action: 'finish-task', task_id: taskId, streaming: 'duplex' },
              payload: { input: {} },
            }),
          )
        }
        socket?.close()
      } catch {
        // ignore
      }
      resolve({ ok, message, latency_ms: Date.now() - started })
    }

    try {
      socket = new WebSocket(buildAliyunUrl(cfg))
    } catch (e) {
      resolve({ ok: false, message: `无法连接阿里云 ASR：${errorText(e)}` })
      return
    }

    timer = setTimeout(() => finish(false, '连接阿里云 ASR 超时'), 8000)

    socket.onopen = () => {
      try {
        socket.send(JSON.stringify(runTaskMessage(cfg, taskId)))
      } catch {
        finish(false, '发送识别任务失败')
      }
    }
    socket.onmessage = (event) => {
      let response: any
      try {
        response = JSON.parse(event.data as string)
      } catch {
        return
      }
      const name: string = response.header?.event || ''
      if (name === 'task-started') finish(true, `连接成功：模型 ${model}`)
      else if (name === 'task-failed') {
        const code = response.header?.error_code || ''
        const detail = response.header?.error_message || '识别任务启动失败'
        finish(false, `启动识别失败：${detail}${code ? `（${code}）` : ''}`)
      }
    }
    socket.onerror = () => finish(false, `WebSocket 握手被拒绝：${handshakeHint}`)
    socket.onclose = (event) => {
      if (!settled) {
        finish(false, `连接被服务器关闭（code ${event.code}）：${handshakeHint}`)
      }
    }
  })
}
