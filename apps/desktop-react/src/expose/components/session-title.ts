import type { TFn } from '../../i18n'
import type { SidebarCard } from '../../data/sessions-sidebar'

/**
 * **列表 / 预览卡上那条会话该显示的名字**(2026-12-03)。
 *
 * `null` 是「还没起标题」,空白串也是 —— 新建会话的推送卡片先到、后端给它落的
 * 默认名后到(`session/created` 那一拍 `title` 还是空),而这一行在两次数据之间
 * 会露出一格**没有名字的空行**(真机采样:新行先以空串出现,约 50ms 后才变成
 * 「New chat」)。用户读到的就是新建会话时列表闪一下。
 *
 * 所以判据不是 `??`,而是「**trim 之后还有没有字**」:两种缺席给同一句占位名。
 * 三个消费者(侧栏行 / 右键动作的初始名 / 悬停预览卡)读同一只函数,不再各写
 * 一遍 `card.title ?? t(...)`。
 */
export function sessionTitleOf(card: Pick<SidebarCard, 'title' | 'kind'>, t: TFn): string {
  const title = card.title?.trim()
  if (title) return card.title as string
  if (card.kind === 'project') return t('sessionSidebar.untitledProject')
  return t(card.kind === 'chat' ? 'sessionSidebar.untitledChat' : 'sessionSidebar.untitledCoding')
}
