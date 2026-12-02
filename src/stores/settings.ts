import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { LtServiceConfig, LiveChatSettings } from '@/types'
import { inferProvider, PROVIDERS } from '@/constants/providers'

export const SETTINGS_STORAGE_KEY = 'livechat.settings.v1'
export const SETTINGS_VERSION = 1

/** 默认人设提示词；多角色时 prompt.ts 会在此后追加角色列表与 AVATAR 规则 */
export const DEFAULT_SYSTEM_PROMPT =
  '你是一个热情、自然、口语化的数字人助手。回答要简短、直接、适合语音播报，' +
  '不要使用表情符号、markdown、列表或任何无法朗读的符号。'

export function defaultSettings(): LiveChatSettings {
  return {
    version: SETTINGS_VERSION,

    engineMode: 'local',
    localBaseUrl: 'http://127.0.0.1:8010',
    cloudBaseUrl: 'https://www.livetalking.top/api',
    cloudToken: '',
    cloudTtsType: '',
    cloudTtsRefaudio: '',

    llmProvider: 'qwen',
    llmBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    llmApiKey: '',
    llmModel: 'qwen-plus',
    llmTemperature: 0.8,
    llmMaxTokens: 300,

    asrEngine: 'funasr',
    wakeWord: '你好',
    interruptOnSpeech: false,
    funasrHost: 'localhost',
    funasrPort: 10095,
    funasrMode: '2pass',
    funasrSsl: false,
    funasrHotwords: '',
    tencentAppId: '',
    tencentSecretId: '',
    tencentSecretKey: '',
    tencentEngineModel: '16k_zh',
    aliyunApiKey: '',
    aliyunWorkspaceId: '',
    aliyunModel: 'fun-asr-realtime',

    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    memoryWindow: 6,
    showSubtitle: true,
  }
}

/** 逐键合并默认值，避免旧版本缺字段；未知键忽略 */
function normalize(raw: unknown): LiveChatSettings {
  const base = defaultSettings()
  if (!raw || typeof raw !== 'object') return base
  const source = raw as Record<string, unknown>
  const out = { ...base } as Record<string, unknown>
  for (const key of Object.keys(base)) {
    if (key in source && source[key] !== undefined && source[key] !== null) {
      out[key] = source[key]
    }
  }
  out.version = SETTINGS_VERSION
  return out as unknown as LiveChatSettings
}

function load(): LiveChatSettings {
  try {
    const text = localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (!text) return defaultSettings()
    return normalize(JSON.parse(text))
  } catch {
    return defaultSettings()
  }
}

function persist(value: LiveChatSettings) {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // localStorage 不可用（隐私模式等）时静默失败，本次会话仍可用
  }
}

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<LiveChatSettings>(load())

  const isCloud = computed(() => settings.value.engineMode === 'cloud')

  /** 形象管理 / 动作编排 / offer 共用的服务配置 */
  const serviceConfig = computed<LtServiceConfig>(() => ({
    mode: settings.value.engineMode,
    baseUrl:
      settings.value.engineMode === 'cloud'
        ? settings.value.cloudBaseUrl
        : settings.value.localBaseUrl,
    token: settings.value.engineMode === 'cloud' ? settings.value.cloudToken : '',
  }))

  const serviceLabel = computed(() =>
    settings.value.engineMode === 'cloud'
      ? `云服务 · ${settings.value.cloudBaseUrl || '未配置'}`
      : `LiveTalking · ${settings.value.localBaseUrl || '未配置'}`,
  )

  const currentLlmProvider = computed(() =>
    PROVIDERS.find((p) => p.value === settings.value.llmProvider),
  )

  /** 整体应用（配置页保存 / 恢复默认） */
  function apply(next: LiveChatSettings) {
    settings.value = normalize(next)
    persist(settings.value)
  }

  /** 局部更新并持久化 */
  function patch(partial: Partial<LiveChatSettings>) {
    settings.value = { ...settings.value, ...partial }
    persist(settings.value)
  }

  /** 选择 LLM 供应商预设时同步 Base URL / 默认模型 */
  function applyProvider(value: string) {
    const preset = PROVIDERS.find((p) => p.value === value)
    if (!preset) return
    const next: Partial<LiveChatSettings> = { llmProvider: value }
    if (preset.value !== 'custom') {
      next.llmBaseUrl = preset.baseUrl
      next.llmModel = preset.defaultLlmModel || ''
    }
    patch(next)
  }

  /** Base URL 手改后自动回显供应商 */
  function syncProviderFromBaseUrl(baseUrl: string) {
    const detected = inferProvider(baseUrl)
    if (detected !== settings.value.llmProvider) {
      settings.value.llmProvider = detected
    }
  }

  function reset() {
    apply(defaultSettings())
  }

  return {
    settings,
    isCloud,
    serviceConfig,
    serviceLabel,
    currentLlmProvider,
    apply,
    patch,
    applyProvider,
    syncProviderFromBaseUrl,
    reset,
  }
})
