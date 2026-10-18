import { describe, expect, it } from 'vitest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { createStderrLogger } from '@onething/backend-next/logging'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { ThreadsTracker } from '../threads-tracker.js'

describe('ThreadsTracker', () => {
  it('查会话在哪(api.sessions.get)抛错:记一行 warn 带会话 id 与错误,不往外抛', async () => {
    const warnings: Array<Record<string, unknown>> = []
    const log = createStderrLogger('t', (line) => { const row = JSON.parse(line) as Record<string, unknown>; if (row.level === 'warn') warnings.push(row) })
    const api = { log, sessions: { get: () => Promise.reject(new Error('账本 seq 不连续')) } } as unknown as ExtensionApi
    const tracker = new ThreadsTracker(api, { wakeLeadOnBlocked: () => false })
    tracker.observe('ghost', { type: 'run/end' } as SealedSessionRecord)
    await tracker.settled()
    expect(warnings).toEqual([expect.objectContaining({ msg: 'threads session lookup failed', sessionId: 'ghost', err: expect.objectContaining({ message: '账本 seq 不连续' }) })])
  })
})
