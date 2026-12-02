import type { LiveChatSettings, MultiavatarItem } from '@/types'

/** 多角色路由提示词（与 LiveTalking llm.py 的格式保持一致：首行 AVATAR:<id>） */
const ROLE_RULES = `## 输出格式（严格遵守）
第一行必须是：AVATAR:<角色id>
后续每行是该角色的口语化应答，句子以标点结尾。

## 规则
1. 第一行只能输出 AVATAR:<id>，不能有其他内容
2. 回答适合口语播报，不要用表情符号、markdown、列表
3. 简洁自然，3-5 句为宜`

export function buildSystemPrompt(
  settings: LiveChatSettings,
  roles: MultiavatarItem[],
): string {
  const base = (settings.systemPrompt || '').trim()
  const usable = roles.filter((r) => r.avatarid)

  if (usable.length > 1) {
    const list = usable.map((r) => `- ${r.avatarid}: ${r.desc || '通用角色'}`).join('\n')
    return `${base}

你是一个多角色数字人系统的智能路由助手。根据用户提问选择最合适的角色回答。

## 可用角色
${list}

${ROLE_RULES}`
  }

  return `${base}

请用口语化、适合语音播报的方式回答，不要使用表情符号或 markdown。`
}
