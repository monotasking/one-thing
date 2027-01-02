import type { FoldedAssistantMessage, FoldedMeta, FoldedPart, FoldedSession } from '@onething/contract/session-fold'
import type { TaskDescription, TaskEnd, TaskRow, TaskWaitingOn } from '@onething/contract/task'
import type { TaskProgram } from '@onething/backend-next/task'
import { HOP_LIMIT, heldMessageOf } from './session-hops.js'
import type { Session } from './session-commands.js'
import type { SessionIndexRow } from './session-index.js'

const DOING_DETAIL_LIMIT = 80

export interface SessionProgramSource {
  list(): readonly SessionIndexRow[]
  exists(sessionId: string): boolean
  open(sessionId: string): Promise<Session>
  alreadyOpen(sessionId: string): Promise<Session | null> | null
}

export function sessionProgram(sessions: SessionProgramSource): TaskProgram {
  return {
    id: 'session',
    rows: async () => {
      const rows: TaskRow[] = []
      for (const { meta } of sessions.list()) {
        if (meta.deleted) continue
        const session = await sessions.alreadyOpen(meta.id)
        const own = session === null ? [closedRow(meta)] : sessionRowsOf(session.fold())
        if (!meta.archived || own.some((row) => row.state !== 'sleeping')) rows.push(...own)
      }
      return rows
    },
    describe: async (taskId) => {
      const [sessionId, asked] = taskId.split('/')
      if (!sessions.exists(sessionId)) return null
      const session = await sessions.open(sessionId)
      const fold = session.fold()
      const branchId = asked ?? fold.currentBranchId
      return Object.hasOwn(fold.branches, branchId) ? describeSession(session, branchId) : null
    },
  }
}

function describeSession(session: Session, branchId: string): TaskDescription {
  const { settings, open, memory } = session.task()
  return { row: branchRowOf(session.fold(), branchId), settings, settingRows: session.settingRows(), open, memory }
}

export function sessionRowsOf(fold: FoldedSession): TaskRow[] {
  const others = Object.keys(fold.branches).filter((branchId) => branchId !== fold.currentBranchId)
  return [branchRowOf(fold, fold.currentBranchId), ...others.map((branchId) => branchRowOf(fold, branchId)).filter((row) => row.state !== 'sleeping')]
}

function branchRowOf(fold: FoldedSession, branchId: string): TaskRow {
  const { meta } = fold
  const base = { ...sleepingRow(meta), branchId }
  const isCurrent = branchId === fold.currentBranchId
  const own = isCurrent ? base : { ...base, id: `${meta.id}/${branchId}`, parentId: meta.id }
  const run = fold.messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant' && message.branchId === branchId).at(-1)
  if (meta.deleted) return { ...own, state: 'ended', end: endOf(run), endedAt: meta.updatedAt }
  if (isCurrent && run?.status !== 'streaming') {
    const exited = exitedRow(own, meta)
    if (exited !== null) return exited
  }
  if (run === undefined || run.status !== 'streaming') {
    const held = heldMessageOf(fold, branchId)
    if (held === null) return { ...own, end: endOf(run) }
    return { ...own, state: 'waiting', waitingOn: { kind: 'person', label: `已连续互相叫醒 ${HOP_LIMIT} 轮,等你说话`, since: held.time }, end: endOf(run) }
  }
  const waitingOn = waitingOnOf(fold, run)
  return { ...own, state: waitingOn === null ? 'running' : 'waiting', waitingOn, doing: doingOf(run) }
}

function closedRow(meta: FoldedMeta): TaskRow {
  const row = sleepingRow(meta)
  return exitedRow(row, meta) ?? row
}

function exitedRow(row: TaskRow, meta: FoldedMeta): TaskRow | null {
  if (meta.exit === undefined) return null
  return { ...row, state: 'ended', end: { outcome: meta.exit.ok ? 'completed' : 'failed', code: meta.exit.ok ? 0 : 1, summary: meta.exit.summary }, endedAt: meta.exit.time }
}

function sleepingRow(meta: FoldedMeta): TaskRow {
  return {
    id: meta.id, parentId: meta.parentSessionId ?? null, sessionId: meta.id, branchId: null, spaceId: meta.spaceId, program: 'session', label: labelOf(meta),
    state: 'sleeping', waitingOn: null, doing: null, end: null, startedAt: meta.createdAt ?? 0, endedAt: null, output: null,
  }
}

function labelOf(meta: FoldedMeta): string {
  const thread = meta.ordinal === undefined ? [] : [`T${meta.ordinal}`]
  const title = meta.title === null ? [] : [meta.title]
  return [...thread, ...title].join(' ') || `会话 ${meta.id.slice(0, 8)}`
}

function waitingOnOf(fold: FoldedSession, run: FoldedAssistantMessage): TaskWaitingOn | null {
  const asked = fold.permissions.find((permission) => permission.runId === run.id && permission.decision === null)
  return asked === undefined ? null : { kind: 'permission', label: `等你批准:${asked.title}`, since: asked.time }
}

function doingOf(run: FoldedAssistantMessage): string {
  const calls = run.parts.filter((part) => part.kind === 'tool')
  const at = calls.map((part) => part.status).lastIndexOf('pending')
  return at < 0 ? '模型在回答' : `第 ${at + 1} 次工具调用:${callText(calls[at])}`
}

function callText(call: Extract<FoldedPart, { kind: 'tool' }>): string {
  const args = typeof call.args === 'object' && call.args !== null ? Object.values(call.args) : []
  const detail = args.find((value) => typeof value === 'string')?.replace(/\s+/g, ' ').trim() ?? ''
  return detail === '' ? call.toolId : `${call.toolId} ${detail.length > DOING_DETAIL_LIMIT ? `${detail.slice(0, DOING_DETAIL_LIMIT)}…` : detail}`
}

function endOf(run: FoldedAssistantMessage | undefined): TaskEnd | null {
  if (run === undefined) return null
  if (run.status === 'completed') return { outcome: 'completed', code: null, summary: null }
  if (run.status === 'aborted') return { outcome: 'stopped', code: null, summary: null }
  return { outcome: 'failed', code: null, summary: run.error?.message ?? run.rejectedReason, run: { id: run.id, providerId: run.providerId, time: run.error?.time ?? run.time } }
}
