import type { AsrConfig, AsrEvents, AsrSession, AsrTestResult } from './types'
import { createFunasr, testFunasr } from './funasr'
import { createTencent, testTencent } from './tencent'
import { createAliyun, testAliyun } from './aliyun'

export type { AsrConfig, AsrEvents, AsrSession, AsrTestResult } from './types'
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

/** 连接测试：校验地址 / 密钥与识别服务是否可用（不录音） */
export function testAsrConnection(cfg: AsrConfig): Promise<AsrTestResult> {
  switch (cfg.engine) {
    case 'tencent':
      return testTencent(cfg)
    case 'aliyun':
      return testAliyun(cfg)
    case 'funasr':
    default:
      return testFunasr(cfg)
  }
}
