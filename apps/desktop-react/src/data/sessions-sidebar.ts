import type { StoreApi } from 'zustand/vanilla'
import { chooseBackend } from './backends'
import { NextSessionSidebar } from './next/session-sidebar-next'
import type { RunFault } from './run-fault'


export type SidebarCardKind = 'chat' | 'coding' | 'project'

export interface SidebarCard {
  readonly id: string
  readonly kind: SidebarCardKind
  readonly spaceId: string
  readonly title: string | null
  readonly workdir: string | null
  readonly parentId: string | null
  readonly ordinal: number | null
  readonly pinned: boolean
  readonly archived: boolean
  readonly providerId?: string | null
  readonly modelId?: string | null
  readonly channel: boolean
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastUserMessageAt?: number | null
  readonly lastSeq: number
}

export interface SidebarDir {
  readonly path: string
  readonly addedAt: number | null
  readonly activeAt: number
}

export type SidebarThreadStatus = 'running' | 'waiting-approval' | 'blocked' | 'completed' | 'failed' | 'idle'

export type SidebarThreadDoing =
  | { readonly kind: 'answering' }
  | { readonly kind: 'tool'; readonly tool: string; readonly detail: string | null }

export interface SidebarThreadEnding {
  readonly outcome: 'completed' | 'failed' | 'stopped'
  readonly runId: string | null
  readonly fault: RunFault | null
}

export interface SidebarThreadRow {
  readonly id: string
  readonly ordinal: number
  readonly title: string | null
  readonly status: SidebarThreadStatus
  readonly doing: SidebarThreadDoing | null
  readonly wants: string | null
  readonly reason: string | null
  readonly summary: string | null
  readonly since: number | null
  readonly ending?: SidebarThreadEnding | null
}

export interface SessionSidebarState {
  readonly phase: 'initial' | 'ready'
  readonly complete: boolean
  readonly error: string | null
  readonly cards: ReadonlyMap<string, SidebarCard>
  readonly dirs: { readonly spaceId: string; readonly items: readonly SidebarDir[] } | null
  readonly threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>>
}

export type SidebarOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string | null; readonly message: string }

export interface SessionSidebarBackend {
  readonly store: StoreApi<SessionSidebarState>
  start(): void
  watchSpace(spaceId: string): void
  refreshDirs(): void
  rename(sessionId: string, title: string): Promise<SidebarOutcome>
  setPinned(sessionId: string, pinned: boolean): Promise<SidebarOutcome>
  setArchived(sessionId: string, archived: boolean): Promise<SidebarOutcome>
  remove(sessionId: string): Promise<SidebarOutcome>
  setWorkdir(sessionId: string, workdir: string): Promise<SidebarOutcome>
  addDir(spaceId: string, path: string): Promise<SidebarOutcome>
  removeDir(spaceId: string, path: string): Promise<SidebarOutcome>
  dispose(): void
}

const built: { current?: SessionSidebarBackend } = {}

const nextSidebar = (): SessionSidebarBackend => {
  built.current = new NextSessionSidebar()
  return built.current
}

export function sessionSidebar(): SessionSidebarBackend | undefined {
  return chooseBackend<SessionSidebarBackend>({ next: nextSidebar })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => built.current?.dispose())
}
