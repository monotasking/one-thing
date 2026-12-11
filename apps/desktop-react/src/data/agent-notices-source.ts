import { create } from 'zustand'
import { t } from '../i18n'
import { notify } from '../services/notify'
import type { NotifyLevel } from '../services/notify'
import { acpAgentsQuery } from './acp-agents-source'


export interface AgentNotice {
  id: string
  sessionId: string
  agentId: string
  message: string
  title?: string
  level: AgentNoticeLevel
  at: number
}

export type AgentNoticeLevel = 'info' | 'success' | 'warn' | 'error'

const LEVELS: ReadonlySet<string> = new Set<AgentNoticeLevel>(['info', 'success', 'warn', 'error'])

export const NOTICE_CAP = 50

export interface AgentNoticesPort {
  ready(): Promise<unknown>
  onNotice(callback: (data: unknown) => void): () => void
}

let port: AgentNoticesPort | undefined

export function configureAgentNoticesPort(next: AgentNoticesPort | undefined): void {
  port = next
}

async function realPort(): Promise<AgentNoticesPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  return {
    ready: () => whenConnected(),
    onNotice: (callback) =>
      client.events.onAny((frame) => {
        if (frame.name === 'agent:notification') callback(frame.data)
      }),
  }
}

export function agentNoticeOfFrame(data: unknown, now = Date.now()): Omit<AgentNotice, 'id'> | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  const { sessionId, agentId, message, title, level, at } = record
  if (typeof sessionId !== 'string' || !sessionId) return null
  if (typeof agentId !== 'string' || !agentId) return null
  if (typeof message !== 'string' || !message) return null
  return {
    sessionId,
    agentId,
    message,
    ...(typeof title === 'string' && title ? { title } : {}),
    level: typeof level === 'string' && LEVELS.has(level) ? (level as AgentNoticeLevel) : 'info',
    at: typeof at === 'number' && Number.isFinite(at) ? at : now,
  }
}

interface AgentNoticesState {
  bySession: Readonly<Record<string, readonly AgentNotice[]>>
}

export const useAgentNotices = create<AgentNoticesState>(() => ({ bySession: {} }))

const EMPTY: readonly AgentNotice[] = []

export function useSessionAgentNotices(sessionId: string): readonly AgentNotice[] {
  return useAgentNotices((state) => state.bySession[sessionId] ?? EMPTY)
}

let seq = 0

export function addAgentNotice(notice: Omit<AgentNotice, 'id'>): AgentNotice {
  seq += 1
  const entry: AgentNotice = { ...notice, id: `agent-notice-${seq}` }
  useAgentNotices.setState((state) => {
    const prev = state.bySession[notice.sessionId] ?? EMPTY
    const next = [...prev, entry].sort((a, b) => a.at - b.at)
    return { bySession: { ...state.bySession, [notice.sessionId]: next.slice(-NOTICE_CAP) } }
  })
  return entry
}

function agentNameOf(agentId: string): string {
  const row = acpAgentsQuery.get().data?.find((state) => state.config.id === agentId)
  return row?.config.name || row?.agentInfo?.name || agentId
}

export function agentNoticeTitle(notice: Pick<AgentNotice, 'agentId' | 'title'>, name = agentNameOf(notice.agentId)): string {
  return notice.title
    ? t('chat.agentNotice.title', { agent: name, title: notice.title })
    : t('chat.agentNotice.untitled', { agent: name })
}

const NOTIFY_LEVEL: Record<AgentNoticeLevel, NotifyLevel> = {
  info: 'info',
  success: 'success',
  warn: 'warn',
  error: 'error',
}

export interface AgentNoticesDeps {
  isSessionOnScreen: (sessionId: string) => boolean
}

export function receiveAgentNotice(data: unknown, deps: AgentNoticesDeps): AgentNotice | null {
  const parsed = agentNoticeOfFrame(data)
  if (!parsed) return null
  const entry = addAgentNotice(parsed)
  if (!deps.isSessionOnScreen(entry.sessionId)) {
    notify({
      level: NOTIFY_LEVEL[entry.level],
      title: agentNoticeTitle(entry),
      body: entry.message,
      source: `agent:${entry.agentId}`,
    })
  }
  return entry
}

let unsubscribe: (() => void) | undefined
let starting: Promise<void> | undefined

export function startAgentNotices(deps: AgentNoticesDeps): Promise<void> {
  if (unsubscribe || starting) return starting ?? Promise.resolve()
  starting = (async () => {
    try {
      const p = port ?? (await realPort())
      await p.ready()
      unsubscribe = p.onNotice((data) => {
        receiveAgentNotice(data, deps)
      })
    } catch {
    } finally {
      starting = undefined
    }
  })()
  return starting
}

export function stopAgentNotices(): void {
  unsubscribe?.()
  unsubscribe = undefined
  starting = undefined
  useAgentNotices.setState({ bySession: {} })
}

if (import.meta.hot) {
  import.meta.hot.dispose(stopAgentNotices)
}
