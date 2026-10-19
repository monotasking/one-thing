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
    expect(await desk.ask({ ...request, effects: ['fs_read'] }, { wait: 'forever', unanswered: 'reject' }, r, new AbortController().signal)).toEqual({ decision: 'allow', by: 'policy' })
    const pending = desk.ask(request, { wait: 'forever', unanswered: 'reject' }, r, new AbortController().signal)
    await Promise.resolve()
    expect(desk.pending('s').map((p) => p.requestId)).toEqual(['p1'])
    expect(desk.respond('s', 'p1', 'allow')).toBe(true)
    expect(await pending).toEqual({ decision: 'allow', by: 'user' })
    expect(desk.respond('s', 'p1', 'allow')).toBe(false)
    expect(log).toEqual(['asked p1', 'answered p1 allow user'])
  })

  it('两个会话碰巧用同一个请求 id 时各等各的:两条都挂着、各自答得上,后来的不把先来的顶掉', async () => {
    const desk = new PermissionDesk({ clock: createManualClock(), log: noopLogger })
    const { r } = recorder()
    const first = desk.ask({ ...request, sessionId: 's1' }, { wait: 'forever', unanswered: 'reject' }, r, new AbortController().signal)
    const second = desk.ask({ ...request, sessionId: 's2' }, { wait: 'forever', unanswered: 'reject' }, r, new AbortController().signal)
    await Promise.resolve()
    expect(desk.pending().map((p) => p.sessionId)).toEqual(['s1', 's2'])
    expect(desk.respond('s1', 'p1', 'allow')).toBe(true)
    expect(desk.respond('s2', 'p1', 'deny')).toBe(true)
    expect(await first).toEqual({ decision: 'allow', by: 'user' })
    expect(await second).toEqual({ decision: 'deny', by: 'user' })
    expect(desk.respond('s1', 'p1', 'allow')).toBe(false)
  })

  it('免问与只读是两件事:session_write 配进免问后不问不落账,但仍不算只读;缺省只有 fs_read 既免问又只读,没有效果的算只读', async () => {
    const desk = new PermissionDesk({ clock: createManualClock(), log: noopLogger, autoAllowEffects: ['fs_read', 'session_write'] })
    const { log, r } = recorder()
    expect(await desk.ask({ ...request, effects: ['session_write'] }, { wait: 'forever', unanswered: 'reject' }, r, new AbortController().signal)).toEqual({ decision: 'allow', by: 'policy' })
    expect(log).toEqual([])
    expect([desk.needsAsking(['session_write']), desk.isReadOnly(['session_write'])]).toEqual([false, false])
    expect([desk.isReadOnly(['fs_read']), desk.isReadOnly([]), desk.isReadOnly(['fs_read', 'fs_write'])]).toEqual([true, true, false])
    const plain = new PermissionDesk({ clock: createManualClock(), log: noopLogger })
    expect([plain.needsAsking(['session_write']), plain.needsAsking(['fs_read']), plain.isReadOnly(['fs_read'])]).toEqual([true, false, true])
  })

  it('等待有限且没人答:到点按拒绝处理', async () => {
    const clock = createManualClock()
    const desk = new PermissionDesk({ clock, log: noopLogger })
    const { r } = recorder()
    const pending = desk.ask(request, { wait: 60_000, unanswered: 'reject' }, r, new AbortController().signal)
    await Promise.resolve()
    clock.advance(60_000)
    expect(await pending).toEqual({ decision: 'deny', by: 'timeout' })
    expect(desk.pending()).toEqual([])
  })

  it('等待中中止:卡撤掉、答 deny by aborted 并落账,之后再答不算数;信号进来前就中止了就不问不落账', async () => {
    const desk = new PermissionDesk({ clock: createManualClock(), log: noopLogger })
    const { log, r } = recorder()
    const controller = new AbortController()
    const pending = desk.ask(request, { wait: 'forever', unanswered: 'reject' }, r, controller.signal)
    await Promise.resolve()
    expect(desk.pending('s').map((p) => p.requestId)).toEqual(['p1'])
    controller.abort()
    expect(await pending).toEqual({ decision: 'deny', by: 'aborted' })
    expect(desk.pending()).toEqual([])
    expect(desk.respond('s', 'p1', 'allow')).toBe(false)
    expect(log).toEqual(['asked p1', 'answered p1 deny aborted'])
    expect(await desk.ask({ ...request, requestId: 'p2' }, { wait: 'forever', unanswered: 'reject' }, r, controller.signal)).toEqual({ decision: 'deny', by: 'aborted' })
    expect(log).toEqual(['asked p1', 'answered p1 deny aborted'])
  })
})
