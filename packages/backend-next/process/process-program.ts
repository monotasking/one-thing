import type { TaskEnd, TaskRow } from '@onething/contract/task'
import type { TaskProgram } from '@onething/backend-next/task'
import type { DetachedCall, DetachedCalls } from './process-calls.js'
import { callRef } from './process-handle.js'

export const CALL_PROGRAM_ID = 'call'

export function callProgram(calls: DetachedCalls, spaceOf: (sessionId: string) => string): TaskProgram {
  const rowOf = (call: DetachedCall): TaskRow => ({
    id: callRef(call.sessionId, call.number), parentId: call.sessionId, sessionId: call.sessionId, branchId: null, spaceId: spaceOf(call.sessionId), program: CALL_PROGRAM_ID, label: call.label,
    state: call.state === 'queued' ? 'waiting' : call.state, waitingOn: call.state === 'queued' ? { kind: 'queue', label: '在排队', since: call.startedAt } : null, doing: null, end: endOf(call),
    startedAt: call.startedAt, endedAt: call.endedAt, output: call.outputFile,
  })
  const parse = (taskId: string): { readonly sessionId: string; readonly number: number } | null => {
    const match = /^(.+)#(\d+)$/.exec(taskId)
    return match === null ? null : { sessionId: match[1], number: Number(match[2]) }
  }
  return {
    id: CALL_PROGRAM_ID,
    rows: async () => calls.list().map(rowOf),
    describe: async (taskId) => {
      const id = parse(taskId)
      const call = id === null ? null : calls.find(id.sessionId, id.number)
      return call === null ? null : { row: rowOf(call), settings: null, settingRows: null, open: null, memory: null }
    },
    stop: async (taskId) => {
      const id = parse(taskId)
      const stopped = id === null ? null : await calls.stop(id.sessionId, id.number)
      return stopped === null ? null : { stopped: stopped.stopped, row: rowOf(stopped.call) }
    },
    clear: (parentId) => calls.clear(parentId),
  }
}

function endOf(call: DetachedCall): TaskEnd | null {
  if (call.end === null) return null
  return { outcome: call.end.outcome, code: call.end.code, summary: call.end.summary }
}
