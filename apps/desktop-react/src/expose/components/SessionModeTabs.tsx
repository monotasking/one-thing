import { useMemo, type ComponentType } from 'react'
import { useT } from '../../i18n'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { Tabs, type TabSpec } from '../../ui/Tabs'
import type { StripHeaderProps } from '../../workbench/kinds'
import { useExposeStore } from '../store'
import { sidebarModeOf, type SidebarMode } from '../sidebar-model'
import { useSessionSidebarUi } from '../sidebar-store'
import s from './SessionSidebar.module.css'

/**
 * **「聊天 | 编程」两格**(S4-b 笔 5;交接 U54 ⑥ / U58,样例页侧栏顶上那一组)。
 *
 * 画法就是侧栏檐上那组标签的画法:`ui/Tabs` 的 `soft` 档、小号(`compact`),坐在红绿灯右边同一条中线上 ——
 * 它是会话总览这块瓦**自带的头**(`ContentKind.stripHeader`,登记在 `content/index.tsx` 的 `PANEL_HEADERS`):
 * 这块瓦独占一片叶时(左架子上的常态)叶的标签条不画「会话」那一格,改画这两格;叶里还有别的格时标签条照常,
 * 这两格画在正文顶上(`placement="inline"`,判据是宿主说的 `headerInStrip`,与待办那块瓦同一条)。
 * 两格只有字、没有图标(`ui/Tabs` 那一档没图标的格名字常显)。
 *
 * 切模式:列表换成那一种(两张列表都常驻,切换只翻显隐,当帧);**那一种上次打开的会话**(本机记着,
 * `sidebar-store.lastOpen`)若还在,就把它换进聊天区 —— 静悄悄地换(`enterSession` 的 `quiet`):键盘留在这两格上,
 * 面板不收。上次打开的已经不在了(删了 / 归档了)就只换列表。
 */

/** 切到某种模式(两格的点击、列表里的键盘、真机门都走这一口)。 */
export function switchSidebarMode(mode: SidebarMode): void {
  const ui = useSessionSidebarUi.getState()
  if (ui.mode === mode) return
  ui.setMode(mode)
  const target = ui.lastOpen[mode]
  if (!target) return
  const state = sessionSidebar()?.store.getState()
  const card = state?.cards.get(target)
  if (!card || card.archived) {
    // 拉齐了还找不到(删了 / 归档了)才忘掉;还在补页时它可能只是在后面那几页里,这一次先不回去。
    if (state?.complete || card?.archived) useSessionSidebarUi.getState().forgetOpen(target)
    return
  }
  // 线程不进侧栏,但它是编程模式里打开过的那一条(从项目里点进去的),照样回到它。
  if ((card.parentId !== null ? 'coding' : sidebarModeOf(card)) !== mode) return
  if (useExposeStore.getState().currentSessionId === target) return
  useExposeStore.getState().enterSession(target, { quiet: true })
}

export function SessionModeTabs({ placement }: { placement: 'strip' | 'inline' }) {
  const t = useT()
  const mode = useSessionSidebarUi((st) => st.mode)
  const items = useMemo<TabSpec[]>(
    () => [
      { id: 'chat', label: t('sessionSidebar.modeChat') },
      { id: 'coding', label: t('sessionSidebar.modeCoding') },
    ],
    [t],
  )
  return (
    <div className={placement === 'strip' ? s.modeStrip : s.modeInline} data-testid="session-mode-tabs">
      <Tabs
        items={items}
        activeId={mode}
        look="soft"
        density="compact"
        label={t('sessionSidebar.modeLabel')}
        onSelect={(id) => switchSidebarMode(id === 'coding' ? 'coding' : 'chat')}
      />
    </div>
  )
}

/** 叶的标签条上那一格(`ContentKind.stripHeader` 交出去的组件)。 */
function SessionModeStripHeader(_props: StripHeaderProps) {
  return <SessionModeTabs placement="strip" />
}

/**
 * 会话总览这块瓦自带的头:新会话列表在场(新后端)时是这两格,旧后端下答 `undefined` —— 叶的标签条照常画
 * 「会话」那一格,与从前逐字相同。只许在连通之后问(挑数据层的那一下要等连通落定)。
 */
export function sessionsStripHeader(): ComponentType<StripHeaderProps> | undefined {
  return sessionSidebar() ? SessionModeStripHeader : undefined
}
