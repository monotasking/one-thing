import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk, type PermissionDeskOptions, type PermissionRecorder } from '../permission.js'

const request = { sessionId: 's', runId: 'r', requestId: 'p1', toolCallId: 't1', title: 'write x', effects: ['fs_write'], alwaysLabel: null }
const outside = { insideTable: false, yolo: false }
const forever = { wait: 'forever', unanswered: 'reject' } as const
const machine = { home: '/home-unused', platform: 'darwin', storePath: '/store-unused' } as const
const settings = { get: () => ({ defaultYolo: false, commandRules: {} }), patch: () => Promise.reject(new Error('这里不记命令规则')) }
const deskWith = (options: Partial<PermissionDeskOptions> = {}) => new PermissionDesk({ clock: createManualClock(), log: noopLogger, machine, settings, ...options })
function recorder() {
  const log: string[] = []
  const r: PermissionRecorder = {
    asked: async (q) => { log.push(`asked ${q.requestId}`) },
    answered: async (id, a) => { log.push(`answered ${id} ${a.decision} ${a.by}${a.always === true ? ' always' : ''}`) },
    waived: async (q) => { log.push(`waived ${q.requestId}`) },
  }
  return { log, r }
}

describe('PermissionDesk', () => {
  it('表内直接放行不落账;表外的落账、等用户、答完落账', async () => {
    const desk = deskWith()
    const { log, r } = recorder()
    expect(await desk.decide(request, { insideTable: true, yolo: false }, forever, r, new AbortController().signal)).toEqual({ decision: 'allow', by: 'policy' })
    const pending = desk.decide(request, outside, forever, r, new AbortController().signal)
    await Promise.resolve()
    expect(desk.pending('s').map((p) => p.requestId)).toEqual(['p1'])
    expect(desk.respond('s', 'p1', 'allow')).toBe(true)
    expect(await pending).toEqual({ decision: 'allow', by: 'user' })
    expect(desk.respond('s', 'p1', 'allow')).toBe(false)
    expect(log).toEqual(['asked p1', 'answered p1 allow user'])
  })

  it('YOLO 开着:表外的不出卡、直接放行,记一条 waived(by yolo);表内的照旧不落账', async () => {
    const desk = deskWith()
    const { log, r } = recorder()
    expect(await desk.decide(request, { insideTable: false, yolo: true }, forever, r, new AbortController().signal)).toEqual({ decision: 'allow', by: 'yolo' })
    expect(await desk.decide({ ...request, requestId: 'p2' }, { insideTable: true, yolo: true }, forever, r, new AbortController().signal)).toEqual({ decision: 'allow', by: 'policy' })
    expect(desk.pending()).toEqual([])
    expect(log).toEqual(['waived p1'])
  })

  it('两个会话碰巧用同一个请求 id 时各等各的:两条都挂着、各自答得上,后来的不把先来的顶掉', async () => {
    const desk = deskWith()
    const { r } = recorder()
    const first = desk.decide({ ...request, sessionId: 's1' }, outside, forever, r, new AbortController().signal)
    const second = desk.decide({ ...request, sessionId: 's2' }, outside, forever, r, new AbortController().signal)
    await Promise.resolve()
    expect(desk.pending().map((p) => p.sessionId)).toEqual(['s1', 's2'])
    expect(desk.respond('s1', 'p1', 'allow')).toBe(true)
    expect(desk.respond('s2', 'p1', 'deny')).toBe(true)
    expect(await first).toEqual({ decision: 'allow', by: 'user' })
    expect(await second).toEqual({ decision: 'deny', by: 'user' })
    expect(desk.respond('s1', 'p1', 'allow')).toBe(false)
  })

  it('卡带了 alwaysLabel 才能答 always:答 = 放行这一次,结果与账都多一个 always;没带的答 always 抛 ALWAYS_NOT_OFFERED、卡照旧等着,之后照常答 allow / deny', async () => {
    const desk = deskWith()
    const { log, r } = recorder()
    const offered = desk.decide({ ...request, alwaysLabel: '以后自动' }, outside, forever, r, new AbortController().signal)
    const plain = desk.decide({ ...request, requestId: 'p2' }, outside, forever, r, new AbortController().signal)
    await Promise.resolve()
    expect(desk.pending('s').map((p) => [p.requestId, p.alwaysLabel])).toEqual([['p1', '以后自动'], ['p2', null]])
    expect(() => desk.respond('s', 'p2', 'always')).toThrow(expect.objectContaining({ code: 'ALWAYS_NOT_OFFERED' }))
    expect(desk.pending('s').map((p) => p.requestId)).toEqual(['p1', 'p2'])
    expect(desk.respond('s', 'p1', 'always')).toBe(true)
    expect(desk.respond('s', 'p2', 'allow')).toBe(true)
    expect(await offered).toEqual({ decision: 'allow', by: 'user', always: true })
    expect(await plain).toEqual({ decision: 'allow', by: 'user' })
    expect(log).toEqual(['asked p1', 'asked p2', 'answered p1 allow user always', 'answered p2 allow user'])
  })

  it('免问与只读是两件事:session_write 配进免问后不算要问,但仍不算只读;缺省只有 fs_read 既免问又只读,没有效果的算只读', () => {
    const desk = deskWith({ autoAllowEffects: ['fs_read', 'session_write'] })
    expect([desk.needsAsking(['session_write']), desk.isReadOnly(['session_write'])]).toEqual([false, false])
    expect([desk.isReadOnly(['fs_read']), desk.isReadOnly([]), desk.isReadOnly(['fs_read', 'fs_write'])]).toEqual([true, true, false])
    const plain = deskWith()
    expect([plain.needsAsking(['session_write']), plain.needsAsking(['fs_read']), plain.isReadOnly(['fs_read'])]).toEqual([true, false, true])
  })

  it('等待有限且没人答:到点按拒绝处理', async () => {
    const clock = createManualClock()
    const desk = deskWith({ clock })
    const { r } = recorder()
    const pending = desk.decide(request, outside, { wait: 60_000, unanswered: 'reject' }, r, new AbortController().signal)
    await Promise.resolve()
    clock.advance(60_000)
    expect(await pending).toEqual({ decision: 'deny', by: 'timeout' })
    expect(desk.pending()).toEqual([])
  })

  it('等待中中止:卡撤掉、答 deny by aborted 并落账,之后再答不算数;信号进来前就中止了就不问不落账,表内的与 YOLO 开着的也一样不放行', async () => {
    const desk = deskWith()
    const { log, r } = recorder()
    const controller = new AbortController()
    const pending = desk.decide(request, outside, forever, r, controller.signal)
    await Promise.resolve()
    expect(desk.pending('s').map((p) => p.requestId)).toEqual(['p1'])
    controller.abort()
    expect(await pending).toEqual({ decision: 'deny', by: 'aborted' })
    expect(desk.pending()).toEqual([])
    expect(desk.respond('s', 'p1', 'allow')).toBe(false)
    expect(log).toEqual(['asked p1', 'answered p1 deny aborted'])
    expect(await desk.decide({ ...request, requestId: 'p2' }, outside, forever, r, controller.signal)).toEqual({ decision: 'deny', by: 'aborted' })
    expect(await desk.decide({ ...request, requestId: 'p3' }, { insideTable: false, yolo: true }, forever, r, controller.signal)).toEqual({ decision: 'deny', by: 'aborted' })
    expect(await desk.decide({ ...request, requestId: 'p4' }, { insideTable: true, yolo: false }, forever, r, controller.signal)).toEqual({ decision: 'deny', by: 'aborted' })
    expect(log).toEqual(['asked p1', 'answered p1 deny aborted'])
  })
})
