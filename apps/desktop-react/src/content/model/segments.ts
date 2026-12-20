import type { ProjectedMessage } from '../../data/chat-view-types'
import type { MessageKey, MessageVars } from '../../i18n'
import type { CompactMarker } from '../compact/marker'
import type { TextBlock } from '../text/text-stream'
import type { BlockModel } from './blocks'
import type { TitleTip } from './title-tip'


export interface BlobRef {
  hash: string
  bytes: number
  mime?: string
}

export type ProjectedToolCall = NonNullable<ProjectedMessage['toolCalls']>[number]

export type ToolOutcomeModel =
  | { text: string }
  | { key: MessageKey; vars?: MessageVars }

export interface ToolRowModel {
  callId: string
  icon: string
  name: string
  headLabel?: string
  command?: string
  workingLabel?: { key: MessageKey; vars?: MessageVars }
  workingCountLabel?: { key: MessageKey; vars?: MessageVars }
  workingSummaryLabel?: { one: MessageKey; many: MessageKey; vars?: MessageVars }
  title?: TitleTip
  summary?: string
  status: string
  outcome?: ToolOutcomeModel
  durationMs?: number
  phase?: 'pending' | 'in_progress'
  locations?: ReadonlyArray<{ path: string; line?: number }>
  terminalId?: string
}

export interface ToolStepModel {
  row: ToolRowModel
  call: ProjectedToolCall
}

export interface ToolCardEntry {
  tool: string
  row: ToolRowModel
  count: number
  children: ToolStepModel[]
  failed: number
}

export interface ToolCardHead {
  icons: string[]
  text: string
  failed: number
  durationMs?: number
  live: boolean
  action?: { key: MessageKey; vars?: MessageVars }
  detail?: string
  rail?: readonly { icon: string; status: string }[]
  counts?: readonly {
    key: MessageKey
    vars?: MessageVars
    count: number
    summaryOne: MessageKey
    summaryMany: MessageKey
    summaryVars?: MessageVars
  }[]
}

export interface ToolCardModel {
  steps: ToolStepModel[]
  running?: boolean
  thinking?: boolean
  entries: ToolCardEntry[]
  head?: ToolCardHead
  total: number
  failed: number
  face?: string
}

export interface ResearchSource {
  id: string
  url: string
  title?: string
  domain: string
  excerpt?: string
  excerptMarks?: ReadonlyArray<readonly [number, number]>
  callId: string
  opened: boolean
  openCallId?: string
  openStatus?: 'ok' | 'failed'
}

export interface ResearchQueryGroup {
  id: string
  query?: string
  callId?: string
  sources: ResearchSource[]
}

export interface ResearchStep {
  id: string
  kind: 'search' | 'open'
  status: 'running' | 'ok' | 'failed'
  query?: string
  resultCount?: number
  domain?: string
  title?: string
}

export interface ResearchActivity {
  kind: 'search' | 'open'
  query?: string
  domain?: string
  title?: string
}

export interface ResearchEpisodeModel {
  groups: ResearchQueryGroup[]
  sources: ResearchSource[]
  queries: string[]
  steps: ToolStepModel[]
  trail: ResearchStep[]
  openedCount: number
  failed: number
  failedSearches: number
  unreadCount: number
  durationMs?: number
  running: boolean
  active?: ResearchActivity
}

export type SegmentModel =
  | {
      kind: 'thinking'
      blocks: readonly TextBlock[]
      tail: string
      live: boolean
      thinking: boolean
      preview: string
      latest: string
    }
  | {
      kind: 'rich-text'
      blocks: BlockModel[]
      offsets: readonly number[]
      ids?: readonly string[]
      live?: boolean
      closed?: boolean
      text?: string
    }
  | { kind: 'tool-group'; card: ToolCardModel }
  | { kind: 'research'; episode: ResearchEpisodeModel }
  | { kind: 'compact'; marker: CompactMarker }
  | { kind: 'image'; blob: BlobRef }

export type SegmentKind = SegmentModel['kind']
