import type { PresentedResource } from '@shared/events/session-commands'
import type { PermissionResponse } from '@shared/ipc/permissions'
import type { StoreApi } from 'zustand/vanilla'
import type { OverlayEntry } from './chat-fold'
import type { LedgerNotice, ProjectedMessage } from './chat-view-types'
import type { ResolvedSegment } from '../references/segment'
import type { PermissionAsk } from './permission-ask'
import type { PageResultReference } from './page-results'


export type ChatSourceStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface OldVersion {
  readonly branchId: string
  readonly currentRunning: boolean
}

export interface ChatSourceState {
  sessionId: string
  status: ChatSourceStatus
  error?: string
  messages: ProjectedMessage[]
  activeMessageId?: string
  overlay: OverlayEntry[]
  ledgerNotices?: readonly LedgerNotice[]
  permissions: Readonly<Record<string, PermissionAsk>>
  sentTick: number
  lastDeltaAt?: number
  lastActivityAt?: number
  retryPending?: { messageId: string; at: number }
  hasMoreBefore: boolean
  loadingOlder: boolean
  olderTick: number
  toolResults: Readonly<Record<string, 'loading' | 'failed'>>

  open: (sessionId: string) => Promise<void>
  send: (
    text: string,
    attachments?: number,
    segments?: readonly ResolvedSegment[],
    files?: readonly File[],
    presented?: readonly PresentedResource[],
  ) => boolean
  abort: () => void
  retry: (entryId: string) => void
  regenerate: (messageId: string) => boolean
  retryHidden?: boolean
  oldVersion?: OldVersion
  restoring?: string
  showBranch?: (branchId: string) => void
  backToCurrent?: () => void
  restoreBranch?: (branchId: string) => Promise<boolean>
  editMessage?: (messageId: string, text: string) => Promise<boolean>
  compareModels?: (messageId: string, models: readonly { providerId: string; modelId: string }[]) => Promise<boolean>
  respondPermission: (toolCallId: string, decision: PermissionResponse) => void
  loadOlder: () => boolean
  fetchToolResult: (ref: PageResultReference) => void
  dismiss: (entryId: string) => void
  notice: (kind: 'ask-rejected') => void
  reset: () => void
}

export function selectEngineBusy(state: ChatSourceState): boolean {
  return state.activeMessageId !== undefined
}

export function selectCurrentRunning(state: ChatSourceState): boolean {
  return state.oldVersion ? state.oldVersion.currentRunning : selectEngineBusy(state)
}

export interface ChatSource {
  readonly sessionId: string
  readonly store: StoreApi<ChatSourceState>
  getState: () => ChatSourceState
  setState: (partial: Partial<ChatSourceState>) => void
  open: () => Promise<void>
  dispose: () => void
}

export interface ChatRoster {
  find: (sessionId: string) => ChatSource | undefined
  live: () => Iterable<ChatSource>
  present: () => Iterable<ChatSource>
}

export interface ChatRegistryHooks {
  ensureSubscribed: () => Promise<void>
  openCurrent: (sessionId: string) => Promise<void>
  resetAll: () => void
  announceRunEnded: (sessionId: string) => void
}

export interface ChatBackend {
  createMachine: (sessionId: string, registry: ChatRegistryHooks) => ChatSource
  attach: (roster: ChatRoster) => Promise<void>
  detach: () => void
}
