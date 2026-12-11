import { useEffect, useMemo } from 'react'
import { acpRouter, type ACPSessionStateRequest, type ACPSessionStateResponse } from '@shared/ipc/acp'
import type { AcpSessionState } from '@shared/contracts/acp'
import { createQuery, createQueryFamily, useQuery } from './kernel'
import type { Query } from './kernel'
import { useCurrentModelSelection } from './models-source'
import type { ModelSelection } from './models-source'
import { LOCAL_MODE_KINDS } from '../providers/families'


export interface AcpSessionStatePort {
  ready(): Promise<unknown>
  sessionState(request: ACPSessionStateRequest): Promise<ACPSessionStateResponse>
  onSessionState(callback: (state: AcpSessionState) => void): () => void
}

let port: AcpSessionStatePort | undefined
let pending: Promise<AcpSessionStatePort> | undefined

export function configureAcpSessionStatePort(next: AcpSessionStatePort | undefined): void {
  port = next
  pending = undefined
}

export function sessionStateOfFrame(data: unknown): AcpSessionState | null {
  if (!data || typeof data !== 'object') return null
  const state = (data as { state?: unknown }).state
  if (!state || typeof state !== 'object') return null
  const { localSessionId, agentId } = state as { localSessionId?: unknown; agentId?: unknown }
  if (typeof localSessionId !== 'string' || typeof agentId !== 'string') return null
  const raw = state as Partial<AcpSessionState>
  return {
    ...(state as AcpSessionState),
    configOptions: Array.isArray(raw.configOptions) ? raw.configOptions : [],
    commands: Array.isArray(raw.commands) ? raw.commands : [],
    notices: Array.isArray(raw.notices) ? raw.notices : [],
    process: raw.process && typeof raw.process === 'object' ? raw.process : { status: 'disconnected' },
  }
}

async function realPort(): Promise<AcpSessionStatePort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const acp = client.api(acpRouter)
  return {
    ready: () => whenConnected(),
    sessionState: (request) => acp.sessionState(request),
    onSessionState: (callback) =>
      client.events.onAny((frame) => {
        if (frame.name !== 'acp:session-state') return
        const state = sessionStateOfFrame(frame.data)
        if (state) callback(state)
      }),
  }
}

function sessionStatePort(): Promise<AcpSessionStatePort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

const SEP = '\u0000'

export function acpSessionStateKey(sessionId: string, agentId: string): string {
  return `${sessionId}${SEP}${agentId}`
}

function parseKey(key: string): { sessionId: string; agentId: string } {
  const [sessionId = '', agentId = ''] = key.split(SEP)
  return { sessionId, agentId }
}

const pushed = new Map<string, { seq: number; state: AcpSessionState }>()

export const acpSessionStateQuery = createQueryFamily<AcpSessionState | null>('acp.sessionState', async (ctx) => {
  const { sessionId, agentId } = parseKey(ctx.key)
  const before = pushed.get(ctx.key)?.seq ?? 0
  const p = await sessionStatePort()
  await p.ready()
  const answer = await p.sessionState({ sessionId, agentId })
  const latest = pushed.get(ctx.key)
  if (latest && latest.seq !== before) return latest.state
  return answer && answer.agentId === agentId ? answer : null
})


let unsubscribe: (() => void) | undefined
let starting: Promise<void> | undefined
let pushSeq = 0

export function startAcpSessionStateSource(): Promise<void> {
  starting ??= (async () => {
    const p = await sessionStatePort()
    await p.ready()
    unsubscribe?.()
    unsubscribe = p.onSessionState((state) => {
      const key = acpSessionStateKey(state.localSessionId, state.agentId)
      pushSeq += 1
      pushed.set(key, { seq: pushSeq, state })
      if (!acpSessionStateQuery.keys().includes(key)) return
      acpSessionStateQuery.get(key).patch(state)
    })
  })().catch(() => {
    starting = undefined
  })
  return starting
}


export function agentIdOfSelection(selection: ModelSelection | null): string | null {
  if (!selection?.model) return null
  return LOCAL_MODE_KINDS[selection.provider] === 'acp' ? selection.model : null
}

export function useAcpSessionState(sessionId: string): AcpSessionState | null {
  const selection = useCurrentModelSelection(sessionId)
  const agentId = agentIdOfSelection(selection)
  const key = sessionId && agentId ? acpSessionStateKey(sessionId, agentId) : null
  const query = useMemo(() => (key ? acpSessionStateQuery.get(key) : null), [key])
  useEffect(() => {
    if (!query) return
    void startAcpSessionStateSource()
    void query.ensure()
  }, [query])
  return useOptionalQueryData(query)
}

const NONE_QUERY = createQuery<AcpSessionState | null>('acp.sessionState.none', async () => null)

function useOptionalQueryData(query: Query<AcpSessionState | null> | null): AcpSessionState | null {
  const snapshot = useQuery(query ?? NONE_QUERY)
  return query ? (snapshot.data ?? null) : null
}


export function resetAcpSessionStateSource(): void {
  unsubscribe?.()
  unsubscribe = undefined
  starting = undefined
  pending = undefined
  pushed.clear()
  pushSeq = 0
  acpSessionStateQuery.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetAcpSessionStateSource()
  })
}
