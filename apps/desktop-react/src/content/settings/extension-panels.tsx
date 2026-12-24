import type { ReactNode } from 'react'
import { useT, type MessageKey } from '../../i18n'
import { Button } from '../../ui/Button'
import type { SettingsPageId } from './pages'
import { AgentRulesPanel } from './AgentRulesPanel'
import { ApiSpyPanel } from './ApiSpyPanel'
import { WechatPanel } from './WechatPanel'
import { SkillsPanel } from './SkillsPanel'
import { TimerPanel } from './TimerPanel'
import { ToolCallPanel } from './ToolCallPanel'
import { openTasks, showTasksScreen } from '../../tasks/tasks-view'

export interface ExtensionPanel {
  readonly extension: string
  readonly render: () => ReactNode
}

export const EXTENSION_PANELS: readonly ExtensionPanel[] = [
  { extension: 'mcp', render: () => <PageLink page="connectors" action="connectors.manage" /> },
  { extension: 'proxy', render: () => <PageLink page="network" action="extension.proxy.panelAction" /> },
  { extension: 'agent', render: () => <AgentRulesPanel /> },
  { extension: 'api-spy', render: () => <ApiSpyPanel /> },
  { extension: 'wechat', render: () => <WechatPanel /> },
  { extension: 'skills', render: () => <SkillsPanel /> },
  { extension: 'timer', render: () => <TimerPanel /> },
  { extension: 'tool-call', render: () => <ToolCallPanel /> },
  { extension: 'translate-review', render: () => <StartTaskLink kind="translate-review" /> },
]

export function extensionPanelOf(id: string): ExtensionPanel | undefined {
  return EXTENSION_PANELS.find((panel) => panel.extension === id)
}

function PageLink({ page, action }: { page: SettingsPageId; action: MessageKey }) {
  const t = useT()
  return (
    <div>
      <Button variant="ghost" data-testid={`extension-open-${page}`} onClick={() => void import('./store').then((m) => m.openSettingsPage(page))}>
        {t(action)}
      </Button>
    </div>
  )
}

function StartTaskLink({ kind }: { kind: string }) {
  const t = useT()
  return (
    <div>
      <Button variant="ghost"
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
