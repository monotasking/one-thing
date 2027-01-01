import { describe, expect, it } from 'vitest'
import { ViewportAnchor } from '../anchor'
import { FakeScrollPort, type AnchoredElement, type ResizeBatch } from '../scroll-port'
import { FakeFrames } from '../slide'
import { FakeTimers } from '../anchor-recorder'
import type { FollowState } from '../../follow'
import type { ScrollAnchor } from '../../../data/session-view-state'
import type { SeatGeometry } from '../../seat'


const SEAT: SeatGeometry = {
  viewportHeight: 800,
  sendLine: 24,
  reserveBelow: 120,
  userHeight: 60,
  tailHeight: 60,
  lineHeight: 22.4,
}

function setup(options?: { geometry?: Partial<ConstructorParameters<typeof FakeScrollPort>[0]>; returnMs?: number }) {
  const port = new FakeScrollPort({ scrollHeight: 1000, clientHeight: 300, scrollTop: 0, ...options?.geometry })
  const frames = new FakeFrames()
  const timers = new FakeTimers()
  const follows: FollowState[] = []
  const saved: { sessionId: string; anchor: ScrollAnchor | undefined }[] = []
  const state = { now: 1000, anchor: undefined as ScrollAnchor | undefined }
  const anchor = new ViewportAnchor(port, {
    onFollowChange: (next) => void follows.push(next),
    expandHoldMs: 220,
    foldSlackMs: 40,
    slideDurationOf: () => 0,
    ...(options?.returnMs === undefined ? {} : { returnMs: () => options.returnMs! }),
    now: () => state.now,
    frames,
    timers,
    readAnchor: () => state.anchor,
    saveAnchor: (sessionId, a) => void saved.push({ sessionId, anchor: a }),
    settleMs: 120,
  })
  return { port, anchor, follows, saved, state, frames, timers }
}

const grew = (h: number): ResizeBatch => ({ containerChanged: false, columnHeights: [h] })
const container: ResizeBatch = { containerChanged: true, columnHeights: [] }

function fakeAnchorEl(tops: number[]): AnchoredElement {
  let i = 0
  return { alive: () => true, top: () => tops[Math.min(i++, tops.length - 1)] }
}

describe('进场', () => {
  it('pinned + 树上有东西 → 落底一次', () => {
    const { port, anchor } = setup()
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    expect(port.writes).toEqual([{ top: 700, cause: 'tail-growth' }])
  })

  it('空树不落 —— 落了等于什么都没做', () => {
    const { port, anchor } = setup()
    anchor.enter('s1', { hasElement: true, hasMessages: false })
    expect(port.writes).toEqual([])
  })

  it('记着锚点 → 落回那一行,并补一发 `scrolled`(不新开一个 restore 事件)', () => {
    const { port, anchor, follows, state, saved } = setup()
    state.anchor = { messageId: 'm1', offset: -12 }
    port.applyTo = 400
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    expect(port.writes).toEqual([{ top: 400, cause: 'restore' }])
    expect(follows.at(-1)).toMatchObject({ mode: 'browsing', unseen: 'none' })
    expect(saved).toEqual([{ sessionId: 's1', anchor: undefined }])
  })

  it('锚点指着一条不在树上的消息 → 老实落底', () => {
    const { port, anchor } = setup()
    const { state } = setup()
    state.anchor = { messageId: 'gone', offset: 0 }
    port.applyAnswer = false
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    expect(port.writes).toEqual([{ top: 700, cause: 'tail-growth' }])
  })

  it('记着 `bottom` 时照旧走落底那一支(不经 applyAnchor)', () => {
    const { port, anchor, state } = setup()
    state.anchor = 'bottom'
    port.applyTo = 999
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    expect(port.writes).toEqual([{ top: 700, cause: 'tail-growth' }])
  })
})

describe('跟底:座位那两格判据', () => {
  it('pinned 且座位归零 → 贴底', () => {
    const { port, anchor } = setup()
    anchor.beginObserving()
    port.geometry.scrollHeight = 1200
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([{ top: 900, cause: 'tail-growth' }])
  })

  it('座位还没吃光 → 视口一像素不动(内容长进的是座位里)', () => {
    const { port, anchor } = setup()
    anchor.seatActive = true
    anchor.pad.landed = true
    port.seat = SEAT
    anchor.beginObserving()
    port.geometry.scrollHeight = 1200
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([])
  })

  it('交接帧:按「垫块已经归零」的总高贴底,两件合成一次 `setTop`', () => {
    const { port, anchor } = setup()
    anchor.seatActive = true
    anchor.pad.landed = true
    port.seat = SEAT
    anchor.pad.measure()
    anchor.pad.flushNow()
    const written = anchor.pad.written ?? 0
    expect(written).toBeGreaterThan(0)
    port.seat = { ...SEAT, tailHeight: 10_000 }
    anchor.beginObserving()
    port.geometry.scrollHeight = 1200
    port.scrollTo(1200 - 300)
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([{ top: 1200 - written - 300, cause: 'tail-growth' }])
    anchor.pad.flushNow()
    port.geometry.scrollHeight = 1200 - written
    anchor.onResize(grew(1200 - written), 's1')
    expect(port.writes.at(-1)).toEqual({ top: 1200 - written - 300, cause: 'tail-growth' })
  })

  it('落点离此刻比垫块还远 → 不写(那不是交接,是别人的账)', () => {
    const { port, anchor } = setup()
    anchor.seatActive = true
    anchor.pad.landed = true
    port.seat = SEAT
    anchor.pad.measure()
    anchor.pad.flushNow()
    port.seat = { ...SEAT, tailHeight: 10_000 }
    anchor.beginObserving()
    port.scrollTo(0)
    port.geometry.scrollHeight = 100_000
    anchor.onResize(grew(100_000), 's1')
    expect(port.writes).toEqual([])
  })

  it('垫块是**有意**垫着的(吸收了回缩,还没归零)→ 不进交接那一支', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 4000, clientHeight: 300, scrollTop: 3700 } })
    expect(anchor.pad.requestAbsorb(200)).toBeGreaterThan(0)
    expect(anchor.pad.written).toBe(200)
    port.writes.length = 0
    anchor.beginObserving()
    anchor.onResize(grew(4100), 's1')
    expect(anchor.pad.absorbed).toBe(200)
    expect(port.writes).toEqual([])
  })

  it('什么都没变 → 早退(不判丸、不贴底)', () => {
    const { port, anchor, follows } = setup()
    anchor.beginObserving()
    anchor.onResize({ containerChanged: false, columnHeights: [1000] }, 's1')
    expect(port.writes).toEqual([])
    expect(follows).toEqual([])
  })

  it('容器自己变矮 → 重新贴底(它不发滚动事件,没人替它说话)', () => {
    const { port, anchor } = setup()
    anchor.beginObserving()
    port.geometry.clientHeight = 200
    anchor.onResize(container, 's1')
    expect(port.writes).toEqual([{ top: 800, cause: 'tail-growth' }])
  })

  it('内衬变高(视口高没变)→ 不贴底:还判贴底,但一个像素都不写', () => {
    const { port, anchor, follows } = setup({ geometry: { scrollTop: 700 } })
    anchor.beginObserving()
    expect(port.gapNow()).toBe(0)
    port.geometry.scrollHeight = 1040
    anchor.onResize(container, 's1')
    expect(port.writes).toEqual([])
    expect(port.gapNow()).toBe(40)
    expect(follows).toEqual([])
  })

  it('内衬缩回去(浏览器把 scrollTop 钳回新的底)→ 同样一个像素都不写', () => {
    const { port, anchor, follows } = setup({ geometry: { scrollTop: 700 } })
    anchor.beginObserving()
    port.geometry.scrollHeight = 1040
    anchor.onResize(container, 's1')
    port.geometry.scrollHeight = 1000
    port.scrollTo(700)
    anchor.onResize(container, 's1')
    expect(port.writes).toEqual([])
    expect(follows).toEqual([])
  })

  it('内衬变高之后真有内容长出来 → 贴底接回去(那一条老路没动)', () => {
    const { port, anchor, follows } = setup({ geometry: { scrollTop: 700 } })
    anchor.beginObserving()
    port.geometry.scrollHeight = 1040
    anchor.onResize(container, 's1')
    port.geometry.scrollHeight = 1240
    anchor.onResize(grew(1240), 's1')
    expect(port.writes).toEqual([{ top: 940, cause: 'tail-growth' }])
    expect(follows).toEqual([])
  })
})

describe('丸:长出来的那一截在不在视口下面', () => {
  it('browsing + gap 变大 → 点亮', () => {
    const { port, anchor, follows } = setup()
    anchor.beginObserving()
    port.scrollTo(0)
    anchor.onScroll('s1', true)
    expect(follows.at(-1)).toMatchObject({ mode: 'browsing', unseen: 'none' })
    port.geometry.scrollHeight = 1400
    anchor.onResize(grew(1400), 's1')
    expect(follows.at(-1)).toMatchObject({ mode: 'browsing', unseen: 'reply' })
  })

  it('browsing + 长在视口上面(gap 不变)→ 不点亮', () => {
    const { port, anchor, follows } = setup()
    anchor.beginObserving()
    port.scrollTo(0)
    anchor.onScroll('s1', true)
    const before = follows.length
    port.geometry.scrollHeight = 1400
    port.scrollTo(400)
    anchor.onResize(grew(1400), 's1')
    expect(follows.length).toBe(before)
  })
})

describe('「是谁离的底」', () => {
  it('人真往回走了 → 交给状态机', () => {
    const { port, anchor, follows } = setup()
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    port.scrollTo(100)
    anchor.onScroll('s1', true)
    expect(follows.at(-1)).toMatchObject({ mode: 'browsing', unseen: 'none' })
  })

  it('gap 张开但位置没往回走(内容自己长的)→ pinned 不动', () => {
    const { port, anchor, follows } = setup()
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    const before = follows.length
    port.geometry.scrollHeight = 1004.5
    anchor.onScroll('s1', true)
    expect(follows.length).toBe(before)
  })

  it('容器不在手时:判档那一段跳过,去抖那一发照旧重排', () => {
    const { anchor, timers, saved, follows } = setup()
    anchor.onScroll('s1', false)
    expect(follows).toEqual([])
    timers.advance(200)
    expect(saved).toEqual([{ sessionId: 's1', anchor: undefined }])
  })
})

describe('一格意图窗口(G 线 P2-c 合一)', () => {
  it('展开那一下:一像素不动,而且不点亮丸', () => {
    const { port, anchor, follows, state } = setup()
    anchor.beginObserving()
    anchor.reportUserToggle({ open: true, durationMs: 0 })
    port.geometry.scrollHeight = 1400
    anchor.onResize(grew(1400), 's1')
    expect(port.writes).toEqual([])
    expect(follows.at(-1)).toMatchObject({ mode: 'browsing', unseen: 'none' })
    state.now += 221
    port.geometry.scrollHeight = 1500
    anchor.onResize(grew(1500), 's1')
    expect(port.writes).toHaveLength(0)
  })

  it('窗内:按锚的漂移把 `scrollTop` 收回去', () => {
    const { port, anchor } = setup()
    anchor.beginObserving()
    port.scrollTo(500)
    port.foldAnchor = fakeAnchorEl([100, 100, 40])
    anchor.reportUserToggle({ open: false, durationMs: 180 })
    anchor.onResize(grew(900), 's1')
    expect(port.writes).toEqual([])
    anchor.onResize(grew(880), 's1')
    expect(port.writes).toEqual([{ top: 440, cause: 'user-toggle' }])
  })

  it('窗内:上面没东西可让了就夹在 0(让内容动)', () => {
    const { port, anchor } = setup()
    anchor.beginObserving()
    port.scrollTo(10)
    port.foldAnchor = fakeAnchorEl([100, 100, -400])
    anchor.reportUserToggle({ open: false, durationMs: 180 })
    anchor.onResize(grew(900), 's1')
    anchor.onResize(grew(880), 's1')
    expect(port.writes).toEqual([{ top: 0, cause: 'user-toggle' }])
  })

  it('窗口过期 → 当场清掉,这一帧走普通那条路', () => {
    const { port, anchor, state } = setup()
    anchor.beginObserving()
    port.foldAnchor = fakeAnchorEl([100, 40])
    anchor.reportUserToggle({ open: false, durationMs: 180 })
    state.now += 221
    port.geometry.scrollHeight = 1200
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([{ top: 900, cause: 'tail-growth' }])
  })


  it('换会话不带上一条会话的意图(合一之后一句 `clear()` 清掉整格窗)', () => {
    const { port, anchor } = setup()
    anchor.reportUserToggle({ open: true, durationMs: 0 })
    anchor.enter('s2', { hasElement: true, hasMessages: false })
    anchor.beginObserving()
    port.geometry.scrollHeight = 1200
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([{ top: 900, cause: 'tail-growth' }])
  })
})

describe('停靠取回', () => {
  it('浏览档:把位置摆回去,而且到此为止(不往下走)', () => {
    const { port, anchor } = setup()
    anchor.beginObserving()
    port.scrollTo(120)
    anchor.onScroll('s1', true)
    port.scrollTo(0)
    anchor.noteUnpark()
    port.geometry.scrollHeight = 1400
    anchor.onResize(grew(1400), 's1')
    expect(port.writes).toEqual([{ top: 120, cause: 'restore' }])
  })

  it('跟底档:不看记的那个数,照旧往下走贴底(位置是算出来的)', () => {
    const { port, anchor } = setup()
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    port.writes.length = 0
    anchor.noteUnpark()
    port.geometry.scrollHeight = 1400
    anchor.beginObserving()
    anchor.onResize(grew(1400), 's1')
    expect(port.writes).toEqual([{ top: 1100, cause: 'tail-growth' }])
  })
})

describe('发送 / 重试落位', () => {
  it('贴底时发送:座位先写到位,再滑到落点', () => {
    const { port, anchor } = setup()
    anchor.seatActive = true
    port.seat = SEAT
    port.target = 420
    anchor.landOnSendLine()
    expect(anchor.pad.landed).toBe(true)
    expect(port.padHeights).toEqual([22.4 * 6])
    expect(port.writes).toEqual([{ top: 420, cause: 'send-landing' }])
  })

  it('人上翻着发送:一像素不动,座位也不留(规矩 ⑦)', () => {
    const { port, anchor } = setup()
    anchor.seatActive = true
    port.seat = SEAT
    port.target = 420
    port.scrollTo(0)
    anchor.onScroll('s1', true)
    anchor.landOnSendLine()
    expect(anchor.pad.landed).toBe(false)
    expect(port.writes).toEqual([])
  })

  it('停靠中发送:什么都不做(与贴底同一把尺子)', () => {
    const { port, anchor } = setup({ geometry: { clientHeight: 0 } })
    anchor.seatActive = true
    port.seat = SEAT
    port.target = 420
    anchor.landOnSendLine()
    expect(anchor.pad.landed).toBe(false)
    expect(port.writes).toEqual([])
  })

  it('重试:气泡整条都在视口里 → 不滑动(规矩 ⑥ 的字面)', () => {
    const { port, anchor } = setup()
    port.userRect = { top: 10, bottom: 200 }
    port.target = 420
    anchor.landOnRetry()
    expect(anchor.pad.landed).toBe(false)
    expect(port.writes).toEqual([])
  })

  it('重试:气泡在视口上面 → 按发送那条路滑过去', () => {
    const { port, anchor } = setup()
    anchor.seatActive = true
    port.seat = SEAT
    port.userRect = { top: -1400, bottom: -1200 }
    port.target = 420
    anchor.landOnRetry()
    expect(anchor.pad.landed).toBe(true)
    expect(port.writes).toEqual([{ top: 420, cause: 'send-landing' }])
  })
})

describe('进场落锚点之后再对', () => {
  it('第一批尺寸变化照锚点再对一次,位置不再动就当场收手', () => {
    const { port, anchor, state, saved } = setup()
    state.anchor = { messageId: 'm1', offset: -12 }
    port.applyTo = 400
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    anchor.beginObserving()
    port.writes.length = 0
    saved.length = 0
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([{ top: 400, cause: 'restore' }])
    expect(saved).toEqual([{ sessionId: 's1', anchor: undefined }])
  })

  it('还在漂就接着对,而且这一批不判丸也不贴底', () => {
    const { port, anchor, state, follows } = setup()
    state.anchor = { messageId: 'm1', offset: -12 }
    port.applyTo = 400
    anchor.enter('s1', { hasElement: true, hasMessages: true })
    anchor.beginObserving()
    port.writes.length = 0
    const before = follows.length
    port.applyTo = 588
    anchor.onResize(grew(1200), 's1')
    expect(port.writes).toEqual([{ top: 588, cause: 'restore' }])
    expect(follows.length).toBe(before)
  })
})

describe('人亲手开合了一块东西', () => {
  function block(height: number, top: number, tops: number[]) {
    return { height, top, anchor: fakeAnchorEl(tops) }
  }

  it('贴底收起:不垫空白、不钉顶边;内容变矮后照旧贴底,视图回到原处', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 } })
    anchor.beginObserving()
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(120, 40, [40]) })
    expect(port.padHeights).toEqual([])
    expect(port.writes).toEqual([])
    port.geometry.scrollHeight = 880
    anchor.onResize(grew(880), 's1')
    expect(port.writes).toEqual([{ top: 580, cause: 'tail-growth' }])
    expect(anchor.follow.mode).toBe('pinned')
  })

  it('收起之后那一段:每一帧把**被点的那一块**的顶边按回去', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 300 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(120, 40, [10]) })
    port.writes.length = 0
    port.geometry.columnHeight = 880
    anchor.onResize(grew(880), 's1')
    expect(port.writes).toEqual([{ top: 270, cause: 'user-toggle' }])
  })

  it('锚点此刻测不到盒(被藏起来/没排版)时,不拿它的 0 当位移把人拽走,改钉现选的那一块', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 300 } })
    port.foldAnchor = fakeAnchorEl([342, 342])
    anchor.reportUserToggle({
      open: false,
      durationMs: 180,
      block: { height: 120, top: 342, anchor: { alive: () => false, top: () => 0 } },
    })
    port.writes.length = 0
    port.geometry.columnHeight = 880
    anchor.onResize(grew(880), 's1')
    expect(port.writes).toEqual([])
    expect(port.top).toBe(300)
  })

  it('**它不问 `pickFoldAnchor`** —— 报的人点过名了', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 300 } })
    let asked = 0
    port.pickFoldAnchor = () => { asked += 1; return undefined }
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(120, 40, [40]) })
    anchor.onResize(grew(880), 's1')
    expect(asked).toBe(0)
  })

  it('没点名(重试那一路 / 样例页):退回下一帧现选,垫块一格不动', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 300 } })
    let asked = 0
    port.pickFoldAnchor = () => { asked += 1; return fakeAnchorEl([50, 50]) }
    anchor.reportUserToggle({ open: false, durationMs: 180 })
    expect(port.padHeights).toEqual([])
    anchor.onResize(grew(880), 's1')
    expect(asked).toBe(1)
  })

  it('贴底展开:不垫、不钉顶边,长出来的那一截跟着贴底,窗口过后仍贴着', () => {
    const { port, anchor, state } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 } })
    anchor.beginObserving()
    anchor.reportUserToggle({ open: true, durationMs: 180, block: block(120, 40, [10]) })
    expect(port.padHeights).toEqual([])
    port.geometry.scrollHeight = 1400
    anchor.onResize(grew(1400), 's1')
    expect(port.writes).toEqual([{ top: 1100, cause: 'tail-growth' }])
    port.writes.length = 0
    state.now += 221
    port.geometry.scrollHeight = 1500
    anchor.onResize(grew(1500), 's1')
    expect(anchor.follow.mode).toBe('pinned')
    expect(port.writes).toEqual([{ top: 1200, cause: 'tail-growth' }])
  })

  it('离底展开:不垫,把被点的那一块钉在原处', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 3000, clientHeight: 300, scrollTop: 300 } })
    anchor.beginObserving()
    anchor.reportUserToggle({ open: true, durationMs: 180, block: block(120, 60, [60, 60]) })
    port.geometry.scrollHeight = 3200
    anchor.onResize(grew(3200), 's1')
    expect(port.writes).toEqual([])
    expect(anchor.follow.mode).toBe('browsing')
    expect(port.top).toBe(300)
  })

  it('顶边在视口里 → 它一像素不动,位置一格不写(与 09-21 那一档逐字相同)', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 500, clientHeight: 300, scrollTop: 100 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(120, 40, [40]) })
    expect(port.writes).toEqual([])
    expect(port.padHeights).toEqual([20])
  })

  it('顶边在视口上方 → `scrollTop` 同帧往回收到「那一行落在视口上缘」', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 4400, clientHeight: 300, scrollTop: 3700 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(2000, -1500, [0]) })
    expect(port.writes).toEqual([{ top: 2200, cause: 'user-toggle' }])
    expect(port.padHeights?.length).toBe(1)
  })

  it('上内衬不为 0 时落点跟着往下挪(哪天上面多一条带子)', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 4400, clientHeight: 300, scrollTop: 3700 } })
    port.inset = 24
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(2000, -1500, [0]) })
    expect(port.writes).toEqual([{ top: 2176, cause: 'user-toggle' }])
  })

  it('垫块按落点算,而且夹进一屏(真值必然 ≤ 一屏,夹的只是上界那截富余)', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 4400, clientHeight: 300, scrollTop: 3700 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(2000, -1500, [0]) })
    expect(anchor.pad.absorbed).toBeLessThanOrEqual(300)
    expect(anchor.pad.absorbed).toBeGreaterThan(0)
  })

  it('动效档「无」(`durationMs: 0`)照报:窗口是那 40ms 余量,补偿照做', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 300 } })
    anchor.reportUserToggle({ open: false, durationMs: 0, block: block(120, 40, [10]) })
    port.writes.length = 0
    anchor.onResize(grew(880), 's1')
    expect(port.writes).toEqual([{ top: 270, cause: 'user-toggle' }])
  })
})

describe('窗口过期', () => {
  function block(height: number, top: number, tops: number[]) {
    return { height, top, anchor: fakeAnchorEl(tops) }
  }

  it('窗口过期那一次:离底远了就翻成 browsing,不许再贴底', () => {
    const { port, anchor, state, follows } = setup()
    anchor.beginObserving()
    anchor.reportUserToggle({ open: true, durationMs: 180, block: block(120, 40, [40]) })
    port.geometry.scrollHeight = 1900
    state.now += 221
    anchor.onResize(grew(1900), 's1')
    expect(follows.at(-1)?.mode).toBe('browsing')
    expect(port.writes).toEqual([])
  })

  it('重试那一路(收起、点不出被点的那一块)**不重判** —— 座位正握着这一轮', () => {
    const { port, anchor, state, follows } = setup()
    anchor.beginObserving()
    port.foldAnchor = fakeAnchorEl([100, 100])
    anchor.reportUserToggle({ open: false, durationMs: 180 })
    port.geometry.scrollHeight = 1900
    state.now += 221
    anchor.onResize(grew(1900), 's1')
    expect(follows).toEqual([])
    expect(port.writes).toEqual([{ top: 1600, cause: 'tail-growth' }])
  })

  it('过期只交出一次 —— 不然每一批尺寸变化都重判一遍', () => {
    const { port, anchor, state, follows } = setup()
    anchor.beginObserving()
    anchor.reportUserToggle({ open: true, durationMs: 180, block: block(120, 40, [40]) })
    port.geometry.scrollHeight = 1900
    state.now += 221
    anchor.onResize(grew(1900), 's1')
    follows.length = 0
    port.geometry.scrollHeight = 1901
    anchor.onResize(grew(1901), 's1')
    expect(follows).toEqual([])
  })
})

describe('收起到一半被打断', () => {
  function block(height: number, top: number, tops: number[]) {
    return { height, top, anchor: fakeAnchorEl(tops) }
  }

  it('中途再点一次(又展开):后到的那一句说了算,折叠窗被展开窗接替', () => {
    const { port, anchor, state } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 300 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(120, 40, [10]) })
    state.now += 50
    anchor.reportUserToggle({ open: true, durationMs: 180, block: block(20, 40, [40]) })
    port.writes.length = 0
    port.geometry.scrollHeight = 1400
    anchor.onResize(grew(1400), 's1')
    expect(port.writes).toEqual([])
  })

  it('中途来了 `tail-growth`:折叠窗在场时整段早退,不贴底、不判丸', () => {
    const { port, anchor, follows } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 0 } })
    anchor.dispatch({ type: 'scrolled', gap: 700, view: 300 })
    follows.length = 0
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(120, 40, [40]) })
    port.writes.length = 0
    port.geometry.scrollHeight = 1600
    anchor.onResize(grew(1600), 's1')
    expect(port.writes).toEqual([])
    expect(follows).toEqual([])
  })

  it('发送:新行先长进空白里,只收掉多出来的那一截', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 450, clientHeight: 300, scrollTop: 100 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(200, 40, [40]) })
    expect(port.padHeights).toEqual([150])
    port.geometry.scrollHeight = 500
    anchor.landOnSendLine()
    expect(anchor.pad.absorbed).toBe(50)
    expect(port.top).toBe(100)
  })

  it('中途人滚动:折叠窗里一格不收,窗口过了才按「此刻还需要多少」往下收', () => {
    const { port, anchor, state } = setup({ geometry: { scrollHeight: 450, clientHeight: 300, scrollTop: 100 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: block(200, 40, [40]) })
    expect(anchor.pad.absorbed).toBe(150)
    port.scrollTo(50)
    anchor.onScroll('s1', true)
    expect(anchor.pad.absorbed).toBe(150)
    state.now += 221
    anchor.onScroll('s1', true)
    expect(anchor.pad.absorbed).toBe(50)
  })
})

describe('跳转(`jump`)', () => {
  it('落在中间 → browsing(新内容从此不再把人拽走)', () => {
    const { port, anchor, follows } = setup()
    anchor.reportJump({ top: 200 })
    expect(port.writes).toEqual([{ top: 200, cause: 'jump' }])
    expect(follows.at(-1)).toMatchObject({ mode: 'browsing', unseen: 'none' })
  })

  it('落在底 → pinned', () => {
    const { port, anchor, follows } = setup({ geometry: { scrollTop: 200 } })
    anchor.dispatch({ type: 'scrolled', gap: 500, view: 300 })
    expect(follows.at(-1)?.mode).toBe('browsing')
    anchor.reportJump({ top: 700 })
    expect(port.writes).toEqual([{ top: 700, cause: 'jump' }])
    expect(follows.at(-1)).toMatchObject({ mode: 'pinned', unseen: 'none' })
  })

  it('落点**夹进** [0, maxScroll] —— 越界的跳转落在底,不是落在一个不存在的位置', () => {
    const { port, anchor, follows } = setup()
    anchor.reportJump({ top: 99_999 })
    expect(port.writes).toEqual([{ top: 700, cause: 'jump' }])
    expect(follows.at(-1)).toBeUndefined()
    anchor.reportJump({ top: -50 })
    expect(port.writes.at(-1)).toEqual({ top: 0, cause: 'jump' })
  })

  it('平滑那一档照旧平滑(不许变瞬移),而 `lastTop` 留在动画起点', () => {
    const { port, anchor } = setup()
    anchor.reportJump({ top: 400, behavior: 'smooth' })
    expect(port.writes).toEqual([{ top: 400, cause: 'jump', behavior: 'smooth' }])
    expect(port.lastTop).toBe(0)
  })

  it('停靠中(`clientHeight === 0`)一格不做:不写、不判', () => {
    const { port, anchor, follows } = setup({ geometry: { clientHeight: 0 } })
    anchor.reportJump({ top: 200 })
    expect(port.writes).toEqual([])
    expect(follows).toEqual([])
  })
})

describe('出字期间的跟随缓冲', () => {
  const start = (returnMs = 320) => {
    const made = setup({ returnMs, geometry: { scrollHeight: 1000, clientHeight: 700, scrollTop: 300 } })
    made.port.line = 25
    made.anchor.enter('s1', { hasElement: true, hasMessages: true })
    made.anchor.beginObserving()
    made.port.writes.length = 0
    return made
  }
  const grow = (made: ReturnType<typeof start>, height: number) => {
    made.port.geometry.scrollHeight = height
    made.anchor.onResize(grew(height), 's1')
  }

  it('内容长高走缓冲,不当场跳到底,底部也不多留白', () => {
    const made = start()
    made.anchor.setRowFacts('a', 'a', true)
    grow(made, 1100)
    expect(made.port.writes).toEqual([])
    expect(made.anchor.gliding).toBe(true)
    for (let i = 0; i < 120; i += 1) made.frames.tick(1000 / 120)
    expect(made.port.gapNow()).toBe(0)
    expect(made.anchor.pad.height).toBe(0)
    expect(made.anchor.follow.mode).toBe('pinned')
  })

  it('写完后一秒内还在放的字继续缓冲,之后恢复直接到底', () => {
    const made = start()
    made.anchor.setRowFacts('a', 'a', true)
    made.anchor.setRowFacts(undefined, 'a', false)
    grow(made, 1100)
    expect(made.anchor.gliding).toBe(true)
    made.anchor.cancelLanding()
    made.state.now += 1500
    grow(made, 1200)
    expect(made.anchor.gliding).toBe(false)
    expect(made.port.gapNow()).toBe(0)
  })

  it('一次长出超过一屏,直接到底', () => {
    const made = start()
    made.anchor.setRowFacts('a', 'a', true)
    grow(made, 2000)
    expect(made.anchor.gliding).toBe(false)
    expect(made.port.gapNow()).toBe(0)
  })

  it('上翻之后内容再长,不滑', () => {
    const made = start()
    made.anchor.setRowFacts('a', 'a', true)
    made.port.scrollTo(100)
    made.anchor.onScroll('s1', true)
    grow(made, 1100)
    expect(made.anchor.gliding).toBe(false)
    expect(made.port.top).toBe(100)
  })

  it('关掉动效时不缓冲,直接到底', () => {
    const made = start(0)
    made.anchor.setRowFacts('a', 'a', true)
    grow(made, 1100)
    expect(made.anchor.gliding).toBe(false)
    expect(made.port.gapNow()).toBe(0)
  })
})

describe('点回到底', () => {
  function jumpedFrom(top: number) {
    const all = setup({ geometry: { scrollHeight: 3000, clientHeight: 300, scrollTop: top } })
    all.anchor.dispatch({ type: 'scrolled', gap: all.port.gapNow(), view: 300 })
    all.anchor.jumpToBottom()
    return all
  }

  it('落在底部并回到贴底,不留「返回」那一档', () => {
    const { port, anchor, follows } = jumpedFrom(400)
    expect(port.top).toBe(2700)
    expect(follows.at(-1)).toMatchObject({ mode: 'pinned', unseen: 'none', far: false })
    expect(anchor.follow).toMatchObject({ mode: 'pinned', unseen: 'none', far: false })
  })

  it('刚收起过一块、内容还在长时点回到底,不被那一块拉回去', () => {
    const { port, anchor } = setup({ geometry: { scrollHeight: 3000, clientHeight: 300, scrollTop: 400 } })
    anchor.beginObserving()
    anchor.dispatch({ type: 'scrolled', gap: port.gapNow(), view: 300 })
    port.foldAnchor = fakeAnchorEl([100, -2200])
    anchor.reportUserToggle({ open: false, durationMs: 180 })
    anchor.onResize(grew(2900), 's1')
    anchor.jumpToBottom()
    anchor.onResize(grew(3000), 's1')
    expect(port.gapNow()).toBe(0)
    expect(anchor.follow.mode).toBe('pinned')
  })
})

describe('开合之后没有后续尺寸变化也要收尾', () => {
  function pinnedAt(port: FakeScrollPort, top: number, scrollTop: number): AnchoredElement {
    return { alive: () => true, top: () => top + scrollTop - port.top }
  }
  const atBottom = { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 }

  it('离底收起按上限垫,窗口一过就收掉多垫的', () => {
    const { port, anchor, state, timers } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 600 } })
    anchor.reportUserToggle({ open: false, durationMs: 180, block: { height: 250, top: 40, anchor: pinnedAt(port, 40, 600) } })
    expect(anchor.pad.absorbed).toBe(150)
    port.geometry.scrollHeight = 1040
    state.now += 221
    timers.advance(221)
    expect(anchor.pad.absorbed).toBe(10)
    expect(port.padHeights?.at(-1)).toBe(10)
  })

  it('离底展开之后再滚回底,再长出来的内容继续跟', () => {
    const { port, anchor, state, timers } = setup({ geometry: { scrollHeight: 1000, clientHeight: 300, scrollTop: 400 } })
    anchor.beginObserving()
    anchor.dispatch({ type: 'scrolled', gap: 300, view: 300 })
    anchor.reportUserToggle({ open: true, durationMs: 180, block: { height: 100, top: 40, anchor: pinnedAt(port, 40, 400) } })
    port.geometry.scrollHeight = 1100
    anchor.onResize(grew(1100), 's1')
    state.now += 500
    timers.advance(500)
    expect(anchor.follow.mode).toBe('browsing')
    port.scrollTo(800)
    anchor.onScroll('s1', true)
    expect(anchor.follow.mode).toBe('pinned')
    port.geometry.scrollHeight = 1130
    anchor.onResize(grew(1130), 's1')
    expect(anchor.follow.mode).toBe('pinned')
    expect(port.top).toBe(830)
  })

  it('窗口过期后定时器还没跑,滚到底也当场重判,不留到下一次长高', () => {
    const { port, anchor, state } = setup({ geometry: atBottom })
    anchor.beginObserving()
    anchor.reportUserToggle({ open: true, durationMs: 180, block: { height: 100, top: 40, anchor: pinnedAt(port, 40, 700) } })
    state.now += 500
    port.geometry.scrollHeight = 1100
    port.scrollTo(800)
    anchor.onScroll('s1', true)
    port.geometry.scrollHeight = 1130
    anchor.onResize(grew(1130), 's1')
    expect(anchor.follow.mode).toBe('pinned')
  })

  it('窗口里人自己滚了,下一次尺寸变化不把他拽回去', () => {
    const { port, anchor } = setup({ geometry: atBottom })
    anchor.reportUserToggle({ open: true, durationMs: 180, block: { height: 100, top: 40, anchor: pinnedAt(port, 40, 700) } })
    port.scrollTo(600)
    anchor.onScroll('s1', true)
    port.geometry.scrollHeight = 1100
    anchor.onResize(grew(1100), 's1')
    expect(port.top).toBe(600)
  })

  it('流式一直在长,收起窗口照样按时过期', () => {
    const { port, anchor, state } = setup({ geometry: atBottom })
    anchor.beginObserving()
    let height = 1000
    anchor.reportUserToggle({ open: false, durationMs: 180, block: { height: 20, top: 40, anchor: pinnedAt(port, 40, 700) } })
    for (let i = 0; i < 5; i += 1) {
      state.now += 50
      height += 20
      port.geometry.columnHeight = height
      port.geometry.scrollHeight = height
      anchor.onResize(grew(height), 's1')
    }
    port.foldAnchor = undefined
    port.scrollTo(height - 300)
    anchor.onScroll('s1', true)
    port.geometry.scrollHeight = height + 30
    anchor.onResize(grew(height + 30), 's1')
    expect(anchor.follow.mode).toBe('pinned')
  })
})
