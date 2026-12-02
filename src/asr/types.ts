import type { AsrEngine, LiveChatSettings } from '@/types'

export interface AsrEvents {
  /** 识别通道就绪，可以开始说话 */
  onReady?(): void
  /** 中间识别结果（整句当前文本，可直接覆盖展示） */
  onInterim?(text: string): void
  /** 一句话结束（最终文本） */
  onSentenceEnd(text: string): void
  onError?(err: unknown): void
  /** 识别通道关闭（正常或异常） */
  onClose?(): void
}

export interface AsrSession {
  readonly engine: AsrEngine
  start(): void
  stop(): void
}

/** 连接测试结果（不录音，只校验地址/鉴权是否可用） */
export interface AsrTestResult {
  ok: boolean
  message: string
  latency_ms?: number
}

/** 从系统配置中抽取当前引擎所需参数（工厂使用） */
export function asrConfigFromSettings(s: LiveChatSettings) {
  switch (s.asrEngine) {
    case 'tencent':
      return {
        engine: 'tencent' as const,
        echoCancellation: true,
        appId: s.tencentAppId.trim(),
        secretId: s.tencentSecretId.trim(),
        secretKey: s.tencentSecretKey.trim(),
        engineModel: s.tencentEngineModel || '16k_zh',
      }
    case 'aliyun':
      return {
        engine: 'aliyun' as const,
        echoCancellation: true,
        apiKey: s.aliyunApiKey.trim(),
        workspaceId: s.aliyunWorkspaceId.trim(),
        model: s.aliyunModel || 'fun-asr-realtime',
      }
    case 'funasr':
    default:
      return {
        engine: 'funasr' as const,
        echoCancellation: true,
        host: s.funasrHost.trim() || 'localhost',
        port: Number(s.funasrPort) || 10095,
        mode: s.funasrMode || '2pass',
        ssl: s.funasrSsl,
        hotwords: s.funasrHotwords.trim(),
      }
  }
}

export type AsrConfig = ReturnType<typeof asrConfigFromSettings>

/** 统一的错误信息提取 */
export function errorText(err: unknown): string {
  if (!err) return '未知错误'
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message
  const anyErr = err as { message?: string; msg?: string; code?: string | number }
  return anyErr.message || anyErr.msg || (anyErr.code !== undefined ? `错误码 ${anyErr.code}` : '未知错误')
}
