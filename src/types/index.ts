// ── 数字人服务（本地 LiveTalking / 云服务）──

export type EngineMode = 'local' | 'cloud'

export interface LtServiceConfig {
  mode: EngineMode
  /** 本地为引擎地址，云端为云服务 API 根地址 */
  baseUrl: string
  /** 仅云端使用 */
  token: string
}

// ── 形象管理（本地来自 /api/avatar，云端来自 /avatar/list）──
export interface AdminAvatar {
  avatar_id: string
  name: string
  description: string
  model_type: string
  /** pending / running / completed / failed / '' */
  status: string
  thumbnail: string
  created_at: string
  updated_at: string
  /** 云服务：形象记录主键，更新/删除需要（本地按 avatar_id 操作） */
  id?: number
  /** 云服务：生成任务 id，用于刷新页面后恢复轮询 */
  task_id?: string
  /** 云服务：是否公开 */
  is_public?: boolean
}

/** LiveTalking 生成任务状态 */
export interface AvatarTask {
  task_id: string
  model_type: string
  avatar_id: string
  status: string
  progress: number
  error_msg: string
}

// ── 动作编排（本地 /api/multiavatar，云端 /customAction）──
/** 实时切换形象列表项；云端序列化还会带上 id / imgcache_num 等字段，透传即可 */
export interface MultiavatarItem {
  avatarid: string
  desc?: string
  id?: number
  imgcache_num?: number
}

export interface MultiavatarAction {
  id: number
  name: string
  avatar_id: string
  multiavatar_config: MultiavatarItem[]
  description: string
  created_at: string
  updated_at: string
  /** 云服务：动作素材配置（本应用不改动，编辑时原样回传避免清空） */
  custom_config?: any[]
}

/** 发起 WebRTC offer 时可附带的会话参数 */
export interface OfferParams {
  avatar?: string
  model?: string
  multiavatar_config?: string
  /** TTS 处理器类型（云服务豆包为 doubao） */
  tts?: string
  /** 参考音色（豆包音色 ID） */
  refaudio?: string
  /** 参考文本 */
  reftext?: string
  /** TTS 模型名（部分插件使用） */
  tts_model?: string
  /** 自定义动作素材配置 JSON 字符串 */
  custom_config?: string
}

// ── 对话 ──

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** 该句由哪个角色播报（AI 消息） */
  avatarid?: string
  /** 前端生成的时间戳 */
  createdAt: number
}

/** WebRTC DataChannel 事件（LiveTalking 服务端 → 前端） */
export interface DataChannelEvent {
  status?: 'start' | 'end'
  text?: string
  avatarid?: string
  llmstatus?: string
  [key: string]: unknown
}

export type AsrEngine = 'funasr' | 'tencent' | 'aliyun'

export type FunasrMode = 'offline' | 'online' | '2pass'

/** 系统配置（纯前端 localStorage 持久化） */
export interface LiveChatSettings {
  version: number

  // 数字人服务
  engineMode: EngineMode
  localBaseUrl: string
  cloudBaseUrl: string
  cloudToken: string
  /** 云服务 TTS 类型，空表示使用服务端默认 */
  cloudTtsType: string
  /** 云服务参考音色（豆包音色 ID） */
  cloudTtsRefaudio: string

  // LLM
  llmProvider: string
  llmBaseUrl: string
  llmApiKey: string
  llmModel: string
  llmTemperature: number
  llmMaxTokens: number

  // ASR
  asrEngine: AsrEngine
  wakeWord: string
  /** 数字人说话时检测到新语句是否自动打断 */
  interruptOnSpeech: boolean
  // FunASR
  funasrHost: string
  funasrPort: number
  funasrMode: FunasrMode
  funasrSsl: boolean
  funasrHotwords: string
  // Tencent
  tencentAppId: string
  tencentSecretId: string
  tencentSecretKey: string
  tencentEngineModel: string
  // Aliyun
  aliyunApiKey: string
  aliyunWorkspaceId: string
  aliyunModel: string

  // 对话
  systemPrompt: string
  memoryWindow: number
  showSubtitle: boolean
}
