/**
 * 流式回复解析：
 *   1. 第一行解析 AVATAR:<id>（没有则当作正文）；
 *   2. 其余文本按标点分句：
 *      - 句末标点（。！？；换行…）一定切；
 *      - 逗号/顿号/冒号这类停顿在缓冲够长时也切，让数字人早点开口；
 *   3. 超长句按 Unicode 码点强制切分（云端单条 ≤200 字）。
 */

/** 流式分句只在这些「句末」标点处切分 */
const SENTENCE_END = new Set(['。', '！', '？', '；', '\n', '.', '!', '?', ';'])

/**
 * 语气停顿标点：不是句末，但缓冲够长时也切一刀，
 * 否则「你好，今天…」要等整句说完才开口，首句延迟明显。
 */
const SOFT_BREAK = new Set(['，', '、', '：', ',', ':'])

/** 软切的最小长度：太短的片段单独播报会显得破碎 */
const SOFT_BREAK_MIN_CHARS = 8

/** 超长句强制切分时可以参考的标点（含逗号/顿号） */
const CUT_PUNCT = new Set([
  ...SENTENCE_END,
  ...SOFT_BREAK,
])

const EMOJI_RE = new RegExp(
  '[' +
    '\u{1F600}-\u{1F64F}' +
    '\u{1F300}-\u{1F5FF}' +
    '\u{1F680}-\u{1F6FF}' +
    '\u{1F1E0}-\u{1F1FF}' +
    '\u{2702}-\u{27B0}' +
    '\u{24C2}' +
    '\u{1F170}-\u{1F251}' +
    '\u{1F900}-\u{1F9FF}' +
    '\u{1FA00}-\u{1FA6F}' +
    '\u{1FA70}-\u{1FAFF}' +
    '\u{200D}' +
    '\u{FE0F}' +
    '\u{20E3}' +
    ']+',
  'gu',
)

export function stripEmoji(text: string): string {
  return text.replace(EMOJI_RE, '')
}

/** 单句超长时切分；优先在标点处断开，否则按码点硬切 */
export function splitForEngine(text: string, maxChars = 190): string[] {
  const chars = Array.from(text)
  if (chars.length <= maxChars) {
    const t = text.trim()
    return t ? [t] : []
  }
  const out: string[] = []
  let rest = chars
  while (rest.length > maxChars) {
    let cut = -1
    for (let i = maxChars - 1; i >= Math.floor(maxChars / 2); i--) {
      if (CUT_PUNCT.has(rest[i])) {
        cut = i + 1
        break
      }
    }
    if (cut < 0) cut = maxChars
    const chunk = rest.slice(0, cut).join('').trim()
    if (chunk) out.push(chunk)
    rest = rest.slice(cut)
  }
  const tail = rest.join('').trim()
  if (tail) out.push(tail)

  // 硬切后可能留下只有一个标点的尾巴，合并到上一段，避免无意义的单独播报
  const merged: string[] = []
  for (const chunk of out) {
    if (merged.length && Array.from(chunk).length < 2) {
      merged[merged.length - 1] += chunk
    } else {
      merged.push(chunk)
    }
  }
  return merged.filter(Boolean)
}

export class ReplyParser {
  /** LLM 选择的角色 id；未输出 AVATAR 标记时为 null */
  avatarId: string | null = null

  private firstLine = ''
  private firstLineDone = false
  private body = ''
  private finalized = false

  constructor(
    private maxChars = 190,
    private minChars = 2,
    private strip = true,
    /**
     * 是否期待首行 AVATAR 标记（多角色时 true）。
     * 单角色时应为 false：直接分句输出，避免等不到换行而整段延迟到流结束。
     */
    expectMarker = true,
  ) {
    this.firstLineDone = !expectMarker
  }

  /** 喂入一段增量文本，返回本次新产生的完整句子 */
  feed(delta: string): string[] {
    if (this.finalized) return []
    const text = (this.strip ? stripEmoji(delta) : delta).replace(/\r/g, '')
    const out: string[] = []

    for (const ch of text) {
      if (!this.firstLineDone) {
        if (ch === '\n') {
          const first = this.firstLine.trim()
          this.firstLine = ''
          // 跳过开头空行，避免模型先输出一个换行导致 AVATAR 标记被当成正文
          if (!first) continue
          this.firstLineDone = true
          const match = first.match(/^AVATAR:(\S+)/)
          if (match) {
            this.avatarId = match[1]
          } else {
            this.body += first + '\n'
          }
          continue
        }
        this.firstLine += ch
        // 第一行超过 200 字还没有换行：降级为正文
        if (Array.from(this.firstLine).length > 200) {
          this.firstLineDone = true
          this.body += this.firstLine
          this.firstLine = ''
        }
        continue
      }

      this.body += ch
      const isEnd = SENTENCE_END.has(ch)
      // 逗号/顿号/冒号：缓冲够长就先切出去，数字人不必等整句生成完再开口
      const isSoftBreak =
        !isEnd && SOFT_BREAK.has(ch) && this.body.trim().length >= SOFT_BREAK_MIN_CHARS
      if (isEnd || isSoftBreak) {
        const sentence = this.body.trim()
        this.body = ''
        if (Array.from(sentence).length >= this.minChars) {
          out.push(...splitForEngine(sentence, this.maxChars))
        }
      }
    }
    return out
  }

  /** 流结束，返回残余文本（可能为空） */
  finish(): string[] {
    if (this.finalized) return []
    this.finalized = true

    if (!this.firstLineDone) {
      const raw = this.firstLine.trim()
      const match = raw.match(/^AVATAR:(\S+)\s*/)
      if (match) {
        this.avatarId = match[1]
        this.body += raw.slice(match[0].length)
      } else {
        this.body += this.firstLine
      }
      this.firstLine = ''
      this.firstLineDone = true
    }

    const rest = this.body.trim()
    this.body = ''
    if (Array.from(rest).length < this.minChars) return []
    return splitForEngine(rest, this.maxChars)
  }
}
