import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionLifecycleEvent } from '@onething/backend-client/events/session-lifecycle'
import { toSessionSummary } from '../expose/projection'
import type { SessionSummary } from '../expose/types'
import type { SessionsBackend, SessionsPushTarget } from './sessions-backend'
import { sessionsPort } from './sessions-port'
import { messageOf } from './kernel'
import type { CreateSessionOutcome, WorkdirOutcome } from './sessions-source'


const MESSAGE_EVENTS: string[] = [
  SESSION_EVENT_TYPES.MESSAGE_CREATED,
  SESSION_EVENT_TYPES.MESSAGE_USER_CREATED,
  SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED,
  SESSION_EVENT_TYPES.MESSAGE_UPDATED,
  SESSION_EVENT_TYPES.MESSAGE_DELETED,
  SESSION_EVENT_TYPES.MESSAGES_REPLACED,
  SESSION_EVENT_TYPES.STREAM_COMPLETE,
]

async function fetchSessions(): Promise<SessionSummary[]> {
  const port = await sessionsPort()
  const response = await port.listMeta()
  if (!response.success) throw new Error(response.error || 'sessions.listMeta 未成功')
  return (response.sessions ?? []).map(toSessionSummary)
}

async function listen(target: SessionsPushTarget): Promise<() => void> {
  const {
    ledger,
    scheduleRefresh,
    patchLedger,
    invalidateMessages,
    invalidateMarkers,
    invalidateChapters,
    removeSessions,
  } = target

  function onEvent(envelope: SessionEventEnvelope): void {
    const { sessionId } = envelope
    const type = envelope.event?.type
    if (!sessionId || typeof type !== 'string') return

    if (type === SESSION_EVENT_TYPES.SESSION_REMOVED) return

    const known = ledger().some((s) => s.id === sessionId)
    if (!known) {
      scheduleRefresh()
      return
    }

    if (type === SESSION_EVENT_TYPES.SESSION_RENAMED) {
      const name = (envelope.event as { name?: string }).name
      if (typeof name !== 'string') return
      patchLedger((all) =>
        all.some((s) => s.id === sessionId && s.title !== name)
          ? all.map((s) => (s.id === sessionId ? { ...s, title: name } : s))
          : all,
      )
      return
    }

    if (type === SESSION_EVENT_TYPES.SESSION_MODEL_CHANGED) {
      const { provider, model } = envelope.event as { provider?: unknown; model?: unknown }
      if (typeof provider !== 'string' || typeof model !== 'string') return
      patchLedger((all) =>
        all.some((s) => s.id === sessionId && (s.provider !== provider || s.model !== model))
          ? all.map((s) => (s.id === sessionId ? { ...s, provider, model } : s))
          : all,
      )
      return
    }

    if (MESSAGE_EVENTS.includes(type)) {
      patchLedger((all) =>
        all.some((s) => s.id === sessionId && s.updatedAt < envelope.timestamp)
          ? all.map((s) =>
              s.id === sessionId ? { ...s, updatedAt: Math.max(s.updatedAt, envelope.timestamp) } : s,
            )
          : all,
      )
      invalidateMessages(sessionId)
      invalidateMarkers(sessionId)
      if (type === SESSION_EVENT_TYPES.STREAM_COMPLETE) invalidateChapters(sessionId)
    }
  }

  function onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type !== 'deleted') return
    const gone = new Set(event.cascadedSessionIds.filter((id) => typeof id === 'string' && id))
    if (gone.size === 0) return
    removeSessions(gone)
  }

  const port = await sessionsPort()
  await port.ready()
  const unsubscribe = port.onSessionEvent(onEvent)
  const unsubscribeLifecycle = port.onSessionLifecycle(onLifecycle)
  return () => {
    unsubscribe()
    unsubscribeLifecycle()
  }
}

async function create(input: { spaceId: string; projectId: string | null }): Promise<CreateSessionOutcome> {
  const port = await sessionsPort()
  let created
  try {
    created = await port.create({ workspaceId: input.spaceId })
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
  if (!created?.success || !created.session?.id) {
    return { ok: false, error: created?.error || 'sessions.create 未成功' }
  }
  const sessionId = created.session.id
  if (!input.projectId) return { ok: true, sessionId }

  const landed = await updateWorkdir(port, sessionId, input.projectId)
  return landed.ok ? { ok: true, sessionId } : { ok: true, sessionId, workdirError: landed.error }
}

export async function updateWorkdir(
  port: Awaited<ReturnType<typeof sessionsPort>>,
  sessionId: string,
  workingDirectory: string,
): Promise<WorkdirOutcome> {
  try {
    const updated = await port.updateWorkingDirectory(sessionId, workingDirectory)
    if (!updated?.success) {
      return { ok: false, error: updated?.error || 'sessions.updateWorkingDirectory 未成功' }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

export const legacySessionsBackend: SessionsBackend = {
  fetchSessions,
  listen,
  create,
  setWorkdir: async (sessionId, workdir) => updateWorkdir(await sessionsPort(), sessionId, workdir),
  workdirCanBeAddedLater: true,
}
