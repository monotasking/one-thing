import { FILE_LINES_DEFAULT_LIMIT, fileLinesSource, type HandleSource } from '@onething/backend-next/handle'
import type { DetachedCalls } from './process-calls.js'

export const CALL_HANDLE_KIND = 'call'

export function callRef(sessionId: string, number: number): string {
  return `${sessionId}#${number}`
}

export function callHandleSource(calls: DetachedCalls): HandleSource {
  return fileLinesSource({
    kind: CALL_HANDLE_KIND,
    defaultLimit: FILE_LINES_DEFAULT_LIMIT,
    segmented: true,
    state: (row) => {
      const call = calls.list().find((one) => callRef(one.sessionId, one.number) === row.source.ref)
      if (call === undefined) return { key: 'gone' }
      if (call.state === 'queued') return { key: 'queued', live: true }
      if (call.state === 'running') return { key: 'running', live: true }
      return { key: 'exited', values: { code: call.end?.code ?? call.end?.outcome ?? '?' } }
    },
  })
}
