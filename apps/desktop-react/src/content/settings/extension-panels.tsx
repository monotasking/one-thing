import type { ReactNode } from 'react'
import type { ExtensionRowFacts } from '../../data/extensions-backend'
import type { MessageKey, TFn } from '../../i18n'
import { AgentRulesPanel } from './AgentRulesPanel'
import { ApiSpyPanel } from './ApiSpyPanel'
import { HistoryCompactPanel } from './HistoryCompactPanel'
import { SkillsPanel } from './SkillsPanel'
import { ToolCallPanel } from './ToolCallPanel'
import { ToolReviewPanel } from './ToolReviewPanel'
import { WechatPanel, WechatRosterStatus } from './WechatPanel'

export type ExtensionGroup = 'chat' | 'tools' | 'outside' | 'installed' | 'developing'

export interface ExtensionFace {
  readonly extension: string
  readonly group: ExtensionGroup
  readonly render?: (row: ExtensionRowFacts) => ReactNode
  readonly status?: (row: ExtensionRowFacts, t: TFn) => ReactNode
  readonly ownsSwitch?: boolean
  readonly setOnAnotherPage?: boolean
}

export const EXTENSION_GROUPS: readonly { readonly id: ExtensionGroup; readonly labelKey: MessageKey }[] = [
  { id: 'chat', labelKey: 'extensions.groupChat' },
  { id: 'tools', labelKey: 'extensions.groupTools' },
  { id: 'outside', labelKey: 'extensions.groupOutside' },
  { id: 'installed', labelKey: 'extensions.tierUser' },
  { id: 'developing', labelKey: 'extensions.tierDev' },
]

const textAt = (row: ExtensionRowFacts, key: string): string => String(row.value?.[key] ?? '')

export const EXTENSION_FACES: readonly ExtensionFace[] = [
  { extension: 'agent', group: 'chat', render: () => <AgentRulesPanel /> },
  { extension: 'auto-title', group: 'chat', status: (row, t) => t('extensions.titleLength', { count: textAt(row, 'maxChars') }) },
  { extension: 'history-compact', group: 'chat', render: () => <HistoryCompactPanel /> },
  { extension: 'translate', group: 'chat', status: (row) => textAt(row, 'target') },
  { extension: 'tool-review', group: 'tools', render: () => <ToolReviewPanel /> },
  {
    extension: 'tool-call',
    group: 'tools',
    render: (row) => <ToolCallPanel enabled={row.enabled ?? true} />,
    status: (row, t) => textAt(row, 'modelId') || t('toolCall.sessionModel'),
  },
  { extension: 'skills', group: 'tools', render: () => <SkillsPanel /> },
  { extension: 'computer', group: 'tools', setOnAnotherPage: true },
  { extension: 'wechat', group: 'outside', ownsSwitch: true, render: () => <WechatPanel />, status: () => <WechatRosterStatus /> },
  { extension: 'api-spy', group: 'outside', render: () => <ApiSpyPanel /> },
  { extension: 'mcp', group: 'outside', setOnAnotherPage: true },
  { extension: 'proxy', group: 'outside', setOnAnotherPage: true },
]

export function extensionFaceOf(row: ExtensionRowFacts): ExtensionFace {
  const face = EXTENSION_FACES.find((one) => one.extension === row.id)
  if (face) return face
  return { extension: row.id, group: row.tier === 'user' ? 'installed' : row.tier === 'dev' ? 'developing' : 'outside' }
}
