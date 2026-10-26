import type { ReactNode } from 'react'
import { useT, type MessageKey } from '../../i18n'
import { Button } from '../../ui/Button'
import type { SettingsPageId } from './pages'
import { AgentRulesPanel } from './AgentRulesPanel'
import { WechatPanel } from './WechatPanel'
import { TimerPanel } from './TimerPanel'
import { openTasks, showTasksScreen } from '../../tasks/tasks-view'
import shared from './Settings.module.css'

/**
 * **扩展详情页的自画面登记表**(S4-c)。
 *
 * 绝大多数扩展的设置由详情页按 `settings.get` 交回的说明自动画(`SettingsSchemaForm`),壳里不认识它们。一只扩展要一块
 * 自己的面(它的设置是一整列东西、要扫码登录、已经有自己的一整页……)时,在这里登记一行 `{ extension, render }`:它在壳里的
 * 那个模块 + 这一行,详情页与外壳一个字不改。登记了自画面的扩展,列表行上也不画开关 —— 它的开关归它自己那块面管。
 *
 * 头两行是「这只扩展在设置里已经有自己的一整页」:连接器(增删、开关、先不先问在「连接器」页)与网络代理(开关与地址在
 * 「网络代理」页)。这里只说一句、给一颗去那一页的钮,不再画第二份。
 * 10-26 起多了几行自己的面:对话规则(五种会话各启用哪条、规则文件)、微信(扫码登录、在线、白名单、退出)、定时器(有哪些、下次几点、
 * 增删改)、翻译审校(起一次)—— 它们的设置是一整列东西或要扫码,按说明自动画的表单画不出来。
 */
export interface ExtensionPanel {
  /** 扩展 id(与后端清单里的 id 相同)。 */
  readonly extension: string
  readonly render: () => ReactNode
}

export const EXTENSION_PANELS: readonly ExtensionPanel[] = [
  { extension: 'mcp', render: () => <PageLink page="connectors" note="connectors.manageNote" action="connectors.manage" /> },
  { extension: 'proxy', render: () => <PageLink page="network" note="extension.proxy.panelNote" action="extension.proxy.panelAction" /> },
  { extension: 'agent', render: () => <AgentRulesPanel /> },
  { extension: 'wechat', render: () => <WechatPanel /> },
  { extension: 'timer', render: () => <TimerPanel /> },
  { extension: 'translate-review', render: () => <StartTaskLink kind="translate-review" /> },
]

export function extensionPanelOf(id: string): ExtensionPanel | undefined {
  return EXTENSION_PANELS.find((panel) => panel.extension === id)
}

/**
 * 「它在设置里有自己的一页」:一句话 + 去那一页的钮。跳页走 `openSettingsPage`(动态 import:设置页表 → 扩展页 → 这里 →
 * 设置 store → 设置页表会成环,同 `AgentsSettings` 那一处)。
 */
function PageLink({ page, note, action }: { page: SettingsPageId; note: MessageKey; action: MessageKey }) {
  const t = useT()
  return (
    <div className={shared.settingRow}>
      <div className={shared.settingRowLabel}>{t(note)}</div>
      <Button data-testid={`extension-open-${page}`} onClick={() => void import('./store').then((m) => m.openSettingsPage(page))}>
        {t(action)}
      </Button>
    </div>
  )
}

/** 「在任务里新建一次」:任务面那一种任务的「新建」屏(翻译审校今天走这里;起、确认、看结果都在任务面)。 */
function StartTaskLink({ kind }: { kind: string }) {
  const t = useT()
  return (
    <div className={shared.settingRow}>
      <div className={shared.settingRowLabel}>{t('extensionPanel.startTask')}</div>
      <Button
        data-testid={`extension-start-${kind}`}
        onClick={() => {
          showTasksScreen({ kind: 'start', taskKind: kind })
          openTasks()
        }}
      >
        {t('extensionPanel.startTaskAction')}
      </Button>
    </div>
  )
}
