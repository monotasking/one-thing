import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { CALLS_PER_SESSION_LIMIT, CALL_FINISH_GATHER_MS, DetachedCalls, type CallEnding, type CallLaunch, type DetachedCall } from '../process.js'

let clock: ManualClock
let calls: DetachedCalls
beforeEach(() => {
  clock = createManualClock(1_000_000)
  calls = new DetachedCalls({ clock, log: noopLogger })
})
afterEach(async () => { await calls.dispose() })

interface FakeCall {
  readonly launch: CallLaunch
  readonly stops: () => number
  readonly removes: () => number
  end(ending: CallEnding): void
}

function fakeCall(sessionId: string, number: number, patch: Partial<CallLaunch> = {}): FakeCall {
  let resolve: (ending: CallEnding) => void = () => {}
  const ending = new Promise<CallEnding>((done) => { resolve = done })
  let stops = 0
  let removes = 0
  const launch: CallLaunch = {
    sessionId, number, label: `sleep ${number}`, toolId: 'bash', origin: { sessionId, messageId: 'm1' }, branchId: 'main', outputFile: `/out/${sessionId}-${number}.log`,
    startedAt: clock.now(), queued: false, ending,
    stop: () => { stops += 1; resolve({ ok: true, code: null, summary: 'signal SIGKILL' }) },
    remove: () => { removes += 1; return Promise.resolve() },
    ...patch,
  }
  return { launch, stops: () => stops, removes: () => removes, end: (value) => { resolve(value) } }
}

const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve() }

describe('转到后台的调用登记表(task-model §2.5、§4.3)', () => {
  it('号由调用方给(打开表里的号);list 按会话、号排;running 数在跑与排队的;一会话最多 20 条在跑', () => {
    const changed: string[] = []
    calls.onChanged((sessionId) => { changed.push(sessionId) })
    calls.add(fakeCall('a', 2).launch)
    calls.add(fakeCall('b', 1).launch)
    calls.add(fakeCall('a', 1, { queued: true }).launch)
    expect(calls.list().map((call) => `${call.sessionId}#${call.number}:${call.state}`)).toEqual(['a#1:queued', 'a#2:running', 'b#1:running'])
    expect(calls.list('b')).toHaveLength(1)
    expect([calls.running('a'), calls.running('none')]).toEqual([2, 0])
    expect(changed).toEqual(['a', 'b', 'a'])
    expect(CALLS_PER_SESSION_LIMIT).toBe(20)
  })

  it('排着队的轮到了就改成在跑', () => {
    const { started } = calls.add(fakeCall('a', 1, { queued: true }).launch)
    started()
    expect(calls.find('a', 1)?.state).toBe('running')
  })

  it('自己结束的记收场:ok 且退出码 0 或没有退出码算 completed,别的算 failed;同一会话 50ms 里结束的合成一次通知', async () => {
    const finished: (readonly DetachedCall[])[] = []
    calls.onFinished((batch) => { finished.push(batch) })
    const one = fakeCall('a', 1)
    const two = fakeCall('a', 2)
    const other = fakeCall('b', 1)
    for (const call of [one, two, other]) calls.add(call.launch)
    one.end({ ok: true, code: 0, summary: 'exit 0' })
    two.end({ ok: true, code: 2, summary: 'exit 2' })
    other.end({ ok: false, code: null, summary: '工具执行失败' })
    await settle()
    expect(calls.list().map((call) => call.end?.outcome)).toEqual(['completed', 'failed', 'failed'])
    expect(calls.find('a', 1)).toMatchObject({ state: 'ended', end: { code: 0, summary: 'exit 0' }, endedAt: 1_000_000 })
    expect(finished).toEqual([])
    clock.advance(CALL_FINISH_GATHER_MS)
    expect(finished.map((batch) => batch.map((call) => `${call.sessionId}#${call.number}`))).toEqual([['a#1', 'a#2'], ['b#1']])
  })

  it('stop:停在跑的、等它结束再答,记 stopped、不通知;已经结束的答 stopped false;没有的答 null', async () => {
    const finished: unknown[] = []
    calls.onFinished((batch) => { finished.push(batch) })
    const call = fakeCall('a', 1)
    calls.add(call.launch)
    expect(await calls.stop('a', 1)).toMatchObject({ stopped: true, call: { state: 'ended', end: { outcome: 'stopped', summary: null } } })
    expect(call.stops()).toBe(1)
    expect(await calls.stop('a', 1)).toMatchObject({ stopped: false })
    expect(await calls.stop('a', 9)).toBeNull()
    clock.advance(CALL_FINISH_GATHER_MS)
    expect(finished).toEqual([])
  })

  it('clear 只清结束了的并删它们的输出文件;forgetSession 停掉全部、全删、不通知', async () => {
    const finished: unknown[] = []
    calls.onFinished((batch) => { finished.push(batch) })
    const done = fakeCall('a', 1)
    const live = fakeCall('a', 2)
    calls.add(done.launch)
    calls.add(live.launch)
    done.end({ ok: true, code: 0, summary: 'exit 0' })
    await settle()
    expect(await calls.clear('a')).toBe(1)
    expect([done.removes(), live.removes()]).toEqual([1, 0])
    expect(calls.list('a').map((call) => call.number)).toEqual([2])
    await calls.forgetSession('a')
    expect([live.stops(), live.removes()]).toEqual([1, 1])
    expect(calls.list('a')).toEqual([])
    clock.advance(CALL_FINISH_GATHER_MS)
    expect(finished).toEqual([])
  })

  it('facts 给环境块:号、工具、说明、状态、在跑几分钟、收场话', async () => {
    const done = fakeCall('a', 1)
    calls.add(done.launch)
    calls.add(fakeCall('a', 2).launch)
    done.end({ ok: true, code: 0, summary: 'exit 0' })
    await settle()
    clock.advance(5 * 60_000)
    expect(calls.facts('a')).toEqual([
      { number: 1, label: 'sleep 1', toolId: 'bash', state: 'ended', runningMinutes: null, ending: 'exit 0' },
      { number: 2, label: 'sleep 2', toolId: 'bash', state: 'running', runningMinutes: 5, ending: null },
    ])
  })

  it('dispose 停掉全部在跑的,不再通知', async () => {
    const finished: unknown[] = []
    calls.onFinished((batch) => { finished.push(batch) })
    const call = fakeCall('a', 1)
    calls.add(call.launch)
    await calls.dispose()
    expect(call.stops()).toBe(1)
    clock.advance(CALL_FINISH_GATHER_MS)
    expect(finished).toEqual([])
  })
})
