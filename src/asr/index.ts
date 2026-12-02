import type { AsrConfig, AsrEvents, AsrSession } from './types'
import { createFunasr } from './funasr'
import { createTencent } from './tencent'
import { createAliyun } from './aliyun'

export type { AsrConfig, AsrEvents, AsrSession } from './types'
export { asrConfigFromSettings, errorText } from './types'

/** 按引擎创建识别会话（麦克风在每个会话内部按需申请） */
export function createAsr(cfg: AsrConfig, events: AsrEvents): AsrSession {
  switch (cfg.engine) {
    case 'tencent':
      return createTencent(cfg, events)
    case 'aliyun':
      return createAliyun(cfg, events)
    case 'funasr':
    default:
      return createFunasr(cfg, events)
  }
}
