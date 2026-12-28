import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { ComputerActivityFeed } from '../computer-activity.js'
import type { ComputerDriver, ComputerScreenshot } from '../computer-driver.js'
import type { ComputerLeaseHolder } from '../computer-lease.js'
import { COMPUTER_LIVE_BACKOFF_MS, COMPUTER_LIVE_INTERVAL_MS, COMPUTER_LIVE_TTL_MS, ComputerLiveView } from '../computer-live.js'

const shot = (byte: number): ComputerScreenshot => ({ bytes: new Uint8Array([byte]), mime: 'image/jpeg', width: 480, height: 300, pointsPerPixel: 1, origin: { x: 0, y: 0 } })

/** 让排着的微任务(驱动的 Promise、publish)都跑完。 */
const settle = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve() }

function rig(options: { frame?: ComputerDriver['frame'] | null; enabled?: boolean } = {}) {
  const clock = createManualClock(0)
  const published: Array<{ sessionId: string; app: string; byte: number }> = []
  const asked: string[] = []
  const state = { holder: { sessionId: 's', app: 'Calc', since: 0 } as ComputerLeaseHolder | null, enabled: options.enabled ?? true, fail: false, byte: 0 }
  const frame: ComputerDriver['frame'] = options.frame === null ? undefined : options.frame ?? (async (call) => {
    asked.push(call.app)
    if (state.fail) throw new Error('卡住了')
    state.byte += 1
    return shot(state.byte)
  })
  const driver = { frame } as unknown as ComputerDriver
  const live = new ComputerLiveView({
    clock,
    log: noopLogger,
    enabled: () => state.enabled,
    holder: () => state.holder,
    driver: async () => driver,
    publish: (sessionId, app, one) => { published.push({ sessionId, app, byte: one.bytes[0] ?? 0 }) },
  })
  return { clock, live, published, asked, state }
}

describe('操控画面的实时画面', () => {
  it('说要看就每 200 毫秒截一帧;5 秒没再说就停,说不看立刻停', async () => {
    const { clock, live, published } = rig()
    expect(await live.want(true)).toEqual({ running: true, reason: null })
    clock.advance(0); await settle()
    for (let i = 0; i < 4; i += 1) { clock.advance(COMPUTER_LIVE_INTERVAL_MS); await settle() }
    expect(published.map((one) => one.byte)).toEqual([1, 2, 3, 4, 5])
    expect(published[0]).toMatchObject({ sessionId: 's', app: 'Calc' })
    clock.advance(COMPUTER_LIVE_TTL_MS); await settle()
    const stoppedAt = published.length
    clock.advance(COMPUTER_LIVE_INTERVAL_MS * 5); await settle()
    expect(published.length).toBe(stoppedAt)
    await live.want(true)
    clock.advance(0); await settle()
    expect(published.length).toBe(stoppedAt + 1)
    await live.want(false)
    clock.advance(COMPUTER_LIVE_INTERVAL_MS * 5); await settle()
    expect(published.length).toBe(stoppedAt + 1)
  })

  it('不截的三种情况各答一个原因:设置关了、没人占着电脑、驱动截不了单帧', async () => {
    expect(await rig({ enabled: false }).live.want(true)).toEqual({ running: false, reason: 'off' })
    const idle = rig()
    idle.state.holder = null
    expect(await idle.live.want(true)).toEqual({ running: false, reason: 'idle' })
    expect(await rig({ frame: null }).live.want(true)).toEqual({ running: false, reason: 'unsupported' })
  })

  it('没人占着时还在要,有人占着了(poke)就接着截;出错歇 2 秒再试', async () => {
    const { clock, live, published, state, asked } = rig()
    state.holder = null
    await live.want(true)
    clock.advance(COMPUTER_LIVE_INTERVAL_MS * 3); await settle()
    expect(asked).toEqual([])
    state.holder = { sessionId: 's', app: 'Calc', since: 0 }
    live.poke()
    clock.advance(0); await settle()
    expect(published).toHaveLength(1)
    state.fail = true
    clock.advance(COMPUTER_LIVE_INTERVAL_MS); await settle()
    const tries = asked.length
    clock.advance(COMPUTER_LIVE_INTERVAL_MS * 5); await settle()
    expect(asked.length).toBe(tries)
    state.fail = false
    await live.want(true)
    clock.advance(COMPUTER_LIVE_BACKOFF_MS); await settle()
    expect(published.length).toBeGreaterThan(1)
  })

  it('截的这段时间里换了 app,这一帧作废', async () => {
    const { clock, live, published, state } = rig({
      frame: async () => {
        state.holder = { sessionId: 's', app: 'Notes', since: 0 }
        return shot(9)
      },
    })
    await live.want(true)
    clock.advance(0); await settle()
    expect(published).toEqual([])
  })
})

describe('实时帧留在内存里', () => {
  it('另放一圈、只留最新几张;编号和每一步的帧同一条序列;不改「这个 app 最近一帧」;取帧带几何与 live', () => {
    const feed = new ComputerActivityFeed({ clock: createManualClock(0), emit: () => undefined, liveKeep: 2 })
    const look = feed.step({ sessionId: 's', app: 'Calc', phase: 'look', text: '查看', action: null, element: null, shot: { ...shot(1), origin: { x: 5, y: 6 }, pointsPerPixel: 0.5 } })
    expect(look.geometry).toEqual({ origin: { x: 5, y: 6 }, pointsPerPixel: 0.5 })
    const ids = [feed.keepLive('s', 'Calc', shot(2)), feed.keepLive('s', 'Calc', shot(3)), feed.keepLive('s', 'Calc', shot(4))]
    expect(ids).toEqual([2, 3, 4])
    expect(feed.frame(2)).toBeNull()
    expect(feed.frame(4)).toMatchObject({ id: 4, live: true, origin: { x: 0, y: 0 }, pointsPerPixel: 1 })
    expect(feed.frame(1)).toMatchObject({ live: false, origin: { x: 5, y: 6 }, pointsPerPixel: 0.5 })
    const before = feed.step({ sessionId: 's', app: 'Calc', phase: 'before', text: '点', action: { kind: 'click', target: { x: 10, y: 10 }, button: 'left', count: 1 }, element: null })
    expect(before.frame).toBe(1)
  })
})
