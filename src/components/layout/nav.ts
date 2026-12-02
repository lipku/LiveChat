/**
 * 侧边栏导航结构。
 *
 * 顶栏的面包屑和侧边栏的分组导航共用这一份定义，避免两处各写一遍
 * 「路径 → 中文名」的映射而逐渐走样。
 */
import { markRaw, type Component } from 'vue'
import { Avatar, ChatDotRound, Setting, Switch } from '@element-plus/icons-vue'

export interface NavItem {
  path: string
  label: string
  icon: Component
  /** 可选角标（如「商用版」），仅用于提示 */
  badge?: string
}

export interface NavGroup {
  heading: string
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    heading: '工作台',
    items: [{ path: '/', label: '对话控制', icon: markRaw(ChatDotRound) }],
  },
  {
    heading: '数字人引擎',
    items: [
      { path: '/avatars', label: '形象管理', icon: markRaw(Avatar) },
      { path: '/actions', label: '动作编排', icon: markRaw(Switch), badge: '商用版' },
    ],
  },
  {
    heading: '系统',
    items: [{ path: '/settings', label: '系统配置', icon: markRaw(Setting) }],
  },
]

/** 路径 → 中文名，用于顶栏面包屑 */
export const PAGE_LABELS: Record<string, string> = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.path, i.label])),
)
