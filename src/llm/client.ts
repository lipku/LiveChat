/**
 * 浏览器直连 OpenAI 兼容接口（/chat/completions）。
 *
 * 流式解析 SSE：跳过空行与注释，只处理 `data:` 行；`[DONE]` 结束。
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LlmConfig {
  baseUrl: string
  apiKey: string
  model: string
  temperature?: number
  maxTokens?: number
}

export interface TestResult {
  ok: boolean
  message: string
  latency_ms?: number
}

function trimBase(baseUrl: string): string {
  return (baseUrl || '').replace(/\/+$/, '')
}

function headers(cfg: LlmConfig): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
  }
}

async function readError(resp: Response): Promise<string> {
  try {
    const data = await resp.json()
    return (
      (data as any)?.error?.message ||
      (data as any)?.message ||
      (data as any)?.error ||
      `HTTP ${resp.status}`
    )
  } catch {
    return `HTTP ${resp.status}`
  }
}

/** 流式对话：每收到一段文本调用 onDelta；结束后 resolve */
export async function streamChat(
  cfg: LlmConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
  onDelta: (text: string) => void,
): Promise<void> {
  if (!cfg.baseUrl) throw new Error('未配置 LLM Base URL')
  if (!cfg.apiKey) throw new Error('未配置 LLM API Key')
  if (!cfg.model) throw new Error('未配置 LLM 模型')

  const resp = await fetch(`${trimBase(cfg.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: headers(cfg),
    body: JSON.stringify({
      model: cfg.model,
      messages,
      stream: true,
      temperature: cfg.temperature ?? 0.8,
      max_tokens: cfg.maxTokens ?? 300,
    }),
    signal,
  })

  if (!resp.ok) {
    throw new Error(await readError(resp))
  }
  if (!resp.body) throw new Error('LLM 响应为空')

  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  const processLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith(':')) return
    if (!trimmed.startsWith('data:')) return
    const payload = trimmed.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    try {
      const json = JSON.parse(payload)
      const content = json?.choices?.[0]?.delta?.content
      if (typeof content === 'string' && content) onDelta(content)
    } catch {
      // 半包/心跳/非 JSON 片段忽略
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '')
      buffer = buffer.slice(idx + 1)
      processLine(line)
    }
  }
  if (buffer.trim()) processLine(buffer.replace(/\r$/, ''))
}

/** 最小非流式请求，用于「测试连接」 */
export async function testChat(cfg: LlmConfig): Promise<TestResult> {
  if (!cfg.baseUrl) return { ok: false, message: '请先填写 Base URL' }
  if (!cfg.apiKey) return { ok: false, message: '请先填写 API Key' }
  if (!cfg.model) return { ok: false, message: '请先填写模型名' }

  const started = Date.now()
  try {
    const resp = await fetch(`${trimBase(cfg.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers: headers(cfg),
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: 'user', content: '你好' }],
        max_tokens: 8,
        stream: false,
      }),
    })
    if (!resp.ok) return { ok: false, message: await readError(resp) }
    const data = await resp.json()
    const text = data?.choices?.[0]?.message?.content || ''
    return {
      ok: true,
      message: `连接成功${text ? `：${String(text).slice(0, 40)}` : ''}`,
      latency_ms: Date.now() - started,
    }
  } catch (e: any) {
    return {
      ok: false,
      message: e?.message?.includes('Failed to fetch')
        ? '无法连接（可能是跨域限制或地址错误）'
        : e?.message || '连接失败',
    }
  }
}

/** 从 /models 拉取模型 id（部分供应商不支持浏览器跨域，失败时手填即可） */
export async function listModels(cfg: Pick<LlmConfig, 'baseUrl' | 'apiKey'>): Promise<string[]> {
  if (!cfg.baseUrl) throw new Error('请先填写 Base URL')
  if (!cfg.apiKey) throw new Error('请先填写 API Key')
  let resp: Response
  try {
    resp = await fetch(`${trimBase(cfg.baseUrl)}/models`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
    })
  } catch {
    throw new Error('无法连接模型列表接口（可能是跨域限制），可直接手动填写模型名')
  }
  if (!resp.ok) throw new Error(await readError(resp))
  const data = await resp.json()
  const ids: string[] = (data?.data || [])
    .map((m: any) => m?.id)
    .filter((id: unknown): id is string => typeof id === 'string' && !!id)
  return ids.sort()
}
