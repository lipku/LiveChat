import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ElMessage } from 'element-plus'
import type {
  ChatMessage,
  DataChannelEvent,
  LtServiceConfig,
  MultiavatarItem,
} from '@/types'
import { useSettingsStore } from '@/stores/settings'
import { interrupt as apiInterrupt, sendHuman } from '@/api'
import { streamChat, type ChatMessage as LlmMessage } from '@/llm/client'
import { buildSystemPrompt } from '@/llm/prompt'
import { ReplyParser } from '@/llm/parser'
import { createAsr, asrConfigFromSettings, errorText, type AsrSession } from '@/asr'

export type ChatPhase =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'listening'
  | 'thinking'
  | 'speaking'

export interface SessionSnapshot {
  config: LtServiceConfig
  sessionid: string
  /** 待机形象 */
  primaryAvatarId: string
  model: string
  /** 会话可切换角色（与 offer 的 multiavatar_config 同源） */
  multiavatar: MultiavatarItem[]
  tts?: string
  refaudio?: string
}

interface TurnState {
  userText: string
  avatarId: string
  replyText: string
  sentCount: number
  lastSentenceLen: number
}

/** 云端 /stream/human 单条上限 200 字，留出余量 */
const MAX_SENTENCE_CHARS = 190
/**
 * datachannel 的 end 只代表「服务端把最后一段音频发出去了」，
 * 客户端还要经过抖动缓冲和数字人尾帧才真正播完，这里留一点尾巴再切回聆听。
 */
const SPEAKING_TAIL_MS = 400
/** 兜底估算：中文播报约 4 字/秒，用于服务端漏发 end 时推算还要说多久 */
const SPEAKING_CHAR_MS = 320
const WATCHDOG_MIN_MS = 5000
const WATCHDOG_EXTRA_MS = 2000

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export const useConversationStore = defineStore('conversation', () => {
  const settingsStore = useSettingsStore()

  // ── 对外状态 ──
  const phase = ref<ChatPhase>('idle')
  const connected = ref(false)
  const sessionId = ref('')
  const micOn = ref(false)
  const isSpeaking = ref(false)
  const interimText = ref('')
  const liveSubtitle = ref('')
  const activeAvatarId = ref('')
  const messages = ref<ChatMessage[]>([])
  const errorMessage = ref('')

  // ── 内部状态（非响应式）──
  let snapshot: SessionSnapshot | null = null
  let asr: AsrSession | null = null
  let abortController: AbortController | null = null
  let postChain: Promise<void> = Promise.resolve()
  let pendingSentences = 0
  /** 已下发但服务端还没播完的文本字数，用于估算兜底超时 */
  let pendingChars = 0
  /** 服务端已 start 未 end 的播报段数量，用于过滤打断后残留的 end */
  let openSegments = 0
  let streamDone = false
  let llmDone = false
  let currentTurn: TurnState | null = null
  let requestSeq = 0
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null
  let tailTimer: ReturnType<typeof setTimeout> | null = null
  let turns: Array<{ user: string; assistant: string }> = []
  /** ASR 会话代号：忽略旧会话迟到的回调 */
  let asrGen = 0

  const busy = computed(
    () => phase.value === 'thinking' || phase.value === 'speaking' || isSpeaking.value,
  )

  const canTalk = computed(() => connected.value && phase.value !== 'connecting')

  // ── 连接生命周期 ─────────────────────────────────────────────

  /** ChatView 建立 WebRTC 成功后调用 */
  function onWebrtcConnected(sid: string, snap: SessionSnapshot) {
    // AvatarPlayer 可能在 connectionState 变化与 start 返回时各发一次，这里去重
    if (connected.value && sessionId.value === sid) return
    snapshot = { ...snap, sessionid: sid }
    sessionId.value = sid
    connected.value = true
    phase.value = 'connected'
    activeAvatarId.value = snap.primaryAvatarId || 'main'
    errorMessage.value = ''
  }

  function onWebrtcDisconnected() {
    connected.value = false
    phase.value = 'idle'
    sessionId.value = ''
    isSpeaking.value = false
    stopListening()
    resetTurnState()
  }

  // ── 麦克风 / ASR ─────────────────────────────────────────────

  function startListening() {
    if (!connected.value) {
      ElMessage.warning('请先连接数字人')
      return
    }
    stopListening()

    const cfg = asrConfigFromSettings(settingsStore.settings)
    const gen = ++asrGen
    asr = createAsr(cfg, {
      onReady: () => {
        if (gen !== asrGen) return
        micOn.value = true
        if (!busy.value) phase.value = 'listening'
      },
      onInterim: (text) => {
        if (gen !== asrGen) return
        interimText.value = text
      },
      onSentenceEnd: (text) => {
        if (gen !== asrGen) return
        interimText.value = ''
        // ASR 自带 VAD，句末即一句话结束，直接进入对话，不再做二次去抖
        void handleUtterance(text)
      },
      onError: (err) => {
        if (gen !== asrGen) return
        micOn.value = false
        errorMessage.value = errorText(err)
        ElMessage.error(errorMessage.value)
      },
      onClose: () => {
        if (gen !== asrGen) return
        micOn.value = false
        if (phase.value === 'listening') {
          phase.value = connected.value ? 'connected' : 'idle'
        }
      },
    })
    asr.start()
  }

  function stopListening() {
    asrGen += 1
    asr?.stop()
    asr = null
    micOn.value = false
    interimText.value = ''
    if (phase.value === 'listening') {
      phase.value = connected.value ? 'connected' : 'idle'
    }
  }

  // ── 用户语句 ─────────────────────────────────────────────────

  /** ASR 句末入口：唤醒词与「播报中是否打断」策略只作用于语音 */
  async function handleUtterance(raw: string) {
    const text = raw.trim()
    if (!text) return
    if (!connected.value || !snapshot) {
      ElMessage.warning('请先连接数字人')
      return
    }

    const wake = settingsStore.settings.wakeWord.trim()
    const hasWake = !!wake && text.includes(wake)
    let content = text

    if (hasWake) {
      content = text.split(wake).join('').trim()
      if (busy.value) interruptActive()
      if (Array.from(content).length < 2) return
    } else if (busy.value) {
      if (!settingsStore.settings.interruptOnSpeech) return
      interruptActive()
    }

    await runTurn(content)
  }

  /**
   * 文本输入框：用户显式提交，视为明确指令。
   * 因此不做唤醒词过滤（否则输入「你好」会被整句丢掉），
   * 播报中也直接打断当前回复，而不是静默忽略。
   */
  async function sendText(text: string) {
    const value = text.trim()
    if (!value) return
    if (!connected.value || !snapshot) {
      ElMessage.warning('请先连接数字人')
      return
    }
    if (busy.value) interruptActive()
    await runTurn(value)
  }

  // ── LLM 回合 ─────────────────────────────────────────────────

  async function runTurn(userText: string) {
    if (!snapshot) return
    const snap = snapshot
    const llmCfg = {
      baseUrl: settingsStore.settings.llmBaseUrl,
      apiKey: settingsStore.settings.llmApiKey,
      model: settingsStore.settings.llmModel,
      temperature: settingsStore.settings.llmTemperature,
      maxTokens: settingsStore.settings.llmMaxTokens,
    }

    abortCurrentStream()
    resetTurnState()
    const seq = ++requestSeq

    const turn: TurnState = {
      userText,
      avatarId: snap.primaryAvatarId || 'main',
      replyText: '',
      sentCount: 0,
      lastSentenceLen: 0,
    }
    currentTurn = turn
    phase.value = 'thinking'

    messages.value.push({ id: newId(), role: 'user', text: userText, createdAt: Date.now() })
    trimMessages()

    const controller = new AbortController()
    abortController = controller

    const parser = new ReplyParser(
      MAX_SENTENCE_CHARS,
      2,
      true,
      snap.multiavatar.filter((r) => r.avatarid).length > 1,
    )
    const system = buildSystemPrompt(settingsStore.settings, snap.multiavatar)
    const llmMessages: LlmMessage[] = [{ role: 'system', content: system }, ...historyMessages()]
    llmMessages.push({ role: 'user', content: userText })

    const enqueue = (sentences: string[]) => {
      for (const sentence of sentences) {
        if (seq !== requestSeq) return
        if (parser.avatarId) {
          turn.avatarId = resolveAvatar(parser.avatarId, snap)
          activeAvatarId.value = turn.avatarId
        }
        turn.replyText += sentence
        turn.lastSentenceLen = Array.from(sentence).length
        postSentence(sentence, turn, seq)
      }
    }

    try {
      await streamChat(llmCfg, llmMessages, controller.signal, (delta) => {
        if (seq !== requestSeq) return
        enqueue(parser.feed(delta))
      })
      if (seq !== requestSeq) return
      enqueue(parser.finish())
      streamDone = true
      llmDone = true
      if (pendingSentences === 0) {
        scheduleFinishSpeaking()
      } else {
        armWatchdog()
      }
    } catch (err: any) {
      if (seq !== requestSeq || controller.signal.aborted) return
      errorMessage.value = err?.message || '大模型请求失败'
      ElMessage.error(`大模型请求失败：${errorMessage.value}`)
      phase.value = micOn.value ? 'listening' : 'connected'
      currentTurn = null
    }
  }

  /** 串行发送，保证首句（avatarid + interrupt）先到 */
  function postSentence(text: string, turn: TurnState, seq: number) {
    if (!snapshot) return
    const isFirst = turn.sentCount === 0
    turn.sentCount += 1
    pendingSentences += 1
    pendingChars += Array.from(text).length

    const payload = {
      sessionid: snapshot.sessionid,
      text,
      type: 'echo' as const,
      ...(isFirst ? { avatarid: turn.avatarId, interrupt: true } : {}),
    }

    postChain = postChain
      .then(async () => {
        if (seq !== requestSeq) return
        await sendHuman(snapshot!.config, payload)
      })
      .catch((err) => {
        if (seq !== requestSeq) return
        pendingSentences = Math.max(0, pendingSentences - 1)
        pendingChars = Math.max(0, pendingChars - Array.from(text).length)
        errorMessage.value = err?.message || '发送到数字人失败'
        ElMessage.error(errorMessage.value)
      })
  }

  /** DataChannel 事件（由 AvatarPlayer 转发） */
  function onDatachannel(evt: DataChannelEvent) {
    if (evt.status === 'start') {
      openSegments += 1
      clearTail()
      isSpeaking.value = true
      if (phase.value !== 'connecting') phase.value = 'speaking'
      if (typeof evt.text === 'string' && evt.text) {
        liveSubtitle.value = evt.text
        if (typeof evt.avatarid === 'string' && evt.avatarid) {
          activeAvatarId.value = evt.avatarid
        }
        messages.value.push({
          id: newId(),
          role: 'assistant',
          text: evt.text,
          avatarid:
            typeof evt.avatarid === 'string' ? evt.avatarid : activeAvatarId.value || undefined,
          createdAt: Date.now(),
        })
        trimMessages()
      }
      return
    }

    if (evt.status === 'end') {
      // doubao / azure 等引擎被打断时也会补发一个 end；没有 start 配对的 end
      // 属于上一段的残留，直接扣减会把本回合的计数扣少，回答没播完就回到聆听
      if (openSegments === 0) return
      openSegments -= 1
      const total = pendingSentences + 1
      pendingSentences = Math.max(0, pendingSentences - 1)
      const endedChars =
        typeof evt.text === 'string' && evt.text
          ? Array.from(evt.text).length
          : Math.ceil(pendingChars / Math.max(1, total))
      pendingChars = Math.max(0, pendingChars - endedChars)
      if (typeof evt.text === 'string' && evt.text) liveSubtitle.value = evt.text

      if (streamDone && pendingSentences === 0) {
        scheduleFinishSpeaking()
      } else {
        armWatchdog()
      }
    }
  }

  function finishSpeaking() {
    clearWatchdog()
    clearTail()
    const turn = currentTurn
    // 迟到的收尾（新回合已经接手）不要覆盖当前状态
    if (!turn) return
    isSpeaking.value = false
    const reply = turn.replyText.trim()
    if (reply) {
      turns.push({ user: turn.userText, assistant: reply })
      const window = Math.max(1, settingsStore.settings.memoryWindow)
      if (turns.length > window) turns.splice(0, turns.length - window)
    }
    currentTurn = null
    liveSubtitle.value = ''
    phase.value = micOn.value ? 'listening' : connected.value ? 'connected' : 'idle'
  }

  // ── 打断 / 清理 ─────────────────────────────────────────────

  function abortCurrentStream() {
    if (abortController) {
      abortController.abort()
      abortController = null
    }
    requestSeq += 1
  }

  function resetTurnState() {
    abortCurrentStream()
    clearWatchdog()
    clearTail()
    streamDone = false
    llmDone = false
    pendingSentences = 0
    pendingChars = 0
    openSegments = 0
    isSpeaking.value = false
    liveSubtitle.value = ''
    currentTurn = null
  }

  /** 打断当前播报与 LLM 生成 */
  function interruptActive() {
    resetTurnState()
    if (connected.value && snapshot && sessionId.value) {
      apiInterrupt(snapshot.config, sessionId.value).catch(() => {
        // 打断失败不阻塞新回合
      })
    }
    phase.value = micOn.value ? 'listening' : connected.value ? 'connected' : 'idle'
  }

  /** 结束对话（保留 WebRTC 连接） */
  function stopDialog() {
    stopListening()
    interruptActive()
    phase.value = connected.value ? 'connected' : 'idle'
  }

  function clearMessages() {
    messages.value = []
    turns = []
    resetTurnState()
    liveSubtitle.value = ''
    interimText.value = ''
  }

  // ── 内部工具 ─────────────────────────────────────────────────

  function resolveAvatar(id: string, snap: SessionSnapshot): string {
    const items = snap.multiavatar || []
    if (!items.length) return snap.primaryAvatarId || 'main'
    const found = items.some((i) => i.avatarid === id)
    return found ? id : snap.primaryAvatarId || items[0].avatarid
  }

  function historyMessages(): LlmMessage[] {
    const out: LlmMessage[] = []
    for (const t of turns) {
      out.push({ role: 'user', content: t.user })
      if (t.assistant) out.push({ role: 'assistant', content: t.assistant })
    }
    return out
  }

  function trimMessages() {
    const MAX = 300
    if (messages.value.length > MAX) {
      messages.value.splice(0, messages.value.length - MAX)
    }
  }

  /**
   * 服务端迟迟不发 end（打断后 qwen/aliyun 系引擎不会补发）时的兜底：
   * 按还没播完的剩余字数估算时长，期间每收到一个 end 都会重新计时。
   */
  function armWatchdog() {
    clearWatchdog()
    if (pendingSentences <= 0) return
    const ms = Math.max(WATCHDOG_MIN_MS, pendingChars * SPEAKING_CHAR_MS + WATCHDOG_EXTRA_MS)
    watchdogTimer = setTimeout(() => {
      watchdogTimer = null
      if (currentTurn) scheduleFinishSpeaking()
    }, ms)
  }

  function clearWatchdog() {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
    }
  }

  /** 播报收尾统一入口：数据通道的 end 早于客户端听完，留一点尾巴再切状态 */
  function scheduleFinishSpeaking() {
    clearTail()
    tailTimer = setTimeout(() => {
      tailTimer = null
      finishSpeaking()
    }, SPEAKING_TAIL_MS)
  }

  function clearTail() {
    if (tailTimer) {
      clearTimeout(tailTimer)
      tailTimer = null
    }
  }

  return {
    // state
    phase,
    connected,
    sessionId,
    micOn,
    isSpeaking,
    interimText,
    liveSubtitle,
    activeAvatarId,
    messages,
    errorMessage,
    // computed
    busy,
    canTalk,
    // actions
    onWebrtcConnected,
    onWebrtcDisconnected,
    startListening,
    stopListening,
    handleUtterance,
    sendText,
    onDatachannel,
    interruptActive,
    stopDialog,
    clearMessages,
  }
})
