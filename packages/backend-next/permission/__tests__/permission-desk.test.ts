import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk, type PermissionRecorder } from '../permission.js'

const request = { sessionId: 's', runId: 'r', requestId: 'p1', toolCallId: 't1', title: 'write x', effects: ['fs_write'] }
function recorder() {
  const log: string[] = []
  const r: PermissionRecorder = { asked: async (q) => { log.push(`asked ${q.requestId}`) }, answered: async (id, d, by) => { log.push(`answered ${id} ${d} ${by}`) } }
  return { log, r }
}

describe('PermissionDesk', () => {
  it('只读效果直接放行不落账;要问的落账、等用户、答完落账', async () => {
    const desk = new PermissionDesk({ clock: createManualClock(), log: noopLogger })
    const { log, r } = recorder()
    expect(await desk.ask({ ...request, effects: ['fs_read'] }, { wait: 'forever', unanswered: 'reject' }, r)).toEqual({ decision: 'allow', by: 'policy' })
    const pending = desk.ask(request, { wait: 'forever', unanswered: 'reject' }, r)
    await Promise.resolve()
    expect(desk.pending('s').map((p) => p.requestId)).toEqual(['p1'])
    expect(desk.respond('p1', 'allow')).toBe(true)
    expect(await pending).toEqual({ decision: 'allow', by: 'user' })
    expect(desk.respond('p1', 'allow')).toBe(false)
    expect(log).toEqual(['asked p1', 'answered p1 allow user'])
  })

  it('等待有限且没人答:到点按拒绝处理', async () => {
    const clock = createManualClock()
    const desk = new PermissionDesk({ clock, log: noopLogger })
    const { r } = recorder()
    const pending = desk.ask(request, { wait: 60_000, unanswered: 'reject' }, r)
    await Promise.resolve()
    clock.advance(60_000)
    expect(await pending).toEqual({ decision: 'deny', by: 'timeout' })
    expect(desk.pending()).toEqual([])
  })
})
