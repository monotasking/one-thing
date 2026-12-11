import { describe, expect, it } from 'vitest'
import { FakeScrollPort } from '../scroll-port'
import { TailPad } from '../tail-pad'
import type { SeatGeometry } from '../../seat'


const GEOMETRY: SeatGeometry = {
  viewportHeight: 800,
  sendLine: 24,
  reserveBelow: 120,
  userHeight: 60,
  tailHeight: 60,
  lineHeight: 22.4,
}

function setup() {
  const port = new FakeScrollPort()
  port.seat = GEOMETRY
  const pad = new TailPad(port)
  return { port, pad }
}

describe('三道闸:没有座位就恒 0(退化为今天的落底 + 跟随)', () => {
  it('这条会话没发过话(`active` 假)→ 0,而且一次几何都不量', () => {
    const { port, pad } = setup()
    let asked = 0
    port.measureSeat = () => {
      asked += 1
      return GEOMETRY
    }
    pad.landed = true
    expect(pad.measure()).toBe(0)
    expect(asked).toBe(0)
  })

  it('发过话但没落位(`landed` 假)→ 0', () => {
    const { pad } = setup()
    pad.active = true
    expect(pad.measure()).toBe(0)
  })

  it('两格都真但量不到几何 → 0', () => {
    const { port, pad } = setup()
    port.seat = undefined
    pad.active = true
    pad.landed = true
    expect(pad.measure()).toBe(0)
  })

  it('两格都真且量得到 → 六行起手(判词在 `seat.ts` 的 `SEAT_LINES`)', () => {
    const { pad } = setup()
    pad.active = true
    pad.landed = true
    expect(pad.measure()).toBeCloseTo(22.4 * 6, 5)
  })
})

describe('量在这一帧、写在下一帧', () => {
  it('`measure()` 自己不写垫块', () => {
    const { port, pad } = setup()
    pad.active = true
    pad.landed = true
    pad.measure()
    expect(port.padHeights).toEqual([])
  })

  it('`flushNow()` 写一次,同值再调不重复写(那格短路)', () => {
    const { port, pad } = setup()
    pad.active = true
    pad.landed = true
    pad.measure()
    pad.flushNow()
    pad.flushNow()
    expect(port.padHeights).toEqual([22.4 * 6])
    expect(pad.written).toBeCloseTo(22.4 * 6, 5)
  })

  it('没有垫块那个元素时**不记账** —— 下次它挂上来那一写不该被短路掉', () => {
    const { port, pad } = setup()
    port.padHeights = undefined
    pad.active = true
    pad.landed = true
    pad.measure()
    pad.flushNow()
    expect(pad.written).toBeUndefined()
    port.padHeights = []
    pad.flushNow()
    expect(port.padHeights).toEqual([22.4 * 6])
  })
})

describe('退役与卸载', () => {
  it('`retire()` 把四格归零 —— 下一条会话的第一次写不会被上一棵树的数短路', () => {
    const { port, pad } = setup()
    pad.active = true
    pad.landed = true
    pad.measure()
    pad.flushNow()
    pad.retire()
    expect(pad.written).toBeUndefined()
    expect(pad.height).toBe(0)
    expect(pad.landed).toBe(false)
    pad.flushNow()
    expect(port.padHeights).toEqual([22.4 * 6, 0])
  })

  it('`height` 今天就是座位那一半(`#absorbed` 是 P2-b 的空位,恒 0)', () => {
    const { pad } = setup()
    pad.active = true
    pad.landed = true
    const seat = pad.measure()
    expect(pad.height).toBe(seat)
  })
})

describe('吸收回缩:两个量,一个写口', () => {
  function atBottom() {
    const port = new FakeScrollPort({ scrollHeight: 1000, clientHeight: 300, scrollTop: 700 })
    return { port, pad: new TailPad(port) }
  }

  it('夹进一屏:要 400、一屏只有 300 → 300(审查裁定 1 删掉了「全有或全无」那条特判)', () => {
    const { port, pad } = atBottom()
    expect(pad.requestAbsorb(400)).toBe(300)
    expect(pad.absorbed).toBe(300)
    expect(port.padHeights).toEqual([300])
  })

  it('恰好一屏:垫满', () => {
    const { port, pad } = atBottom()
    expect(pad.requestAbsorb(300)).toBe(300)
    expect(port.padHeights).toEqual([300])
  })

  it('按落点算:位置往回收多少,要垫的就少多少', () => {
    const port = new FakeScrollPort({ scrollHeight: 4000, clientHeight: 300, scrollTop: 3700 })
    const pad = new TailPad(port)
    expect(pad.requestAbsorb(2000)).toBe(300)
    pad.retire()
    expect(pad.requestAbsorb(2000, 2200)).toBe(300)
    pad.retire()
    expect(pad.requestAbsorb(2000, 1800)).toBe(100)
  })

  it('一屏放得下时一格不夹:收起 120px → 垫 120px', () => {
    const { port, pad } = atBottom()
    expect(pad.requestAbsorb(120)).toBe(120)
    expect(pad.height).toBe(120)
    expect(port.padHeights).toEqual([120])
  })

  it('人在上面翻着(gap 够大)→ 一格都不垫:那一下本来就不会钳', () => {
    const port = new FakeScrollPort({ scrollHeight: 5000, clientHeight: 300, scrollTop: 0 })
    const pad = new TailPad(port)
    expect(pad.requestAbsorb(400)).toBe(0)
    expect(pad.absorbed).toBe(0)
    expect(port.padHeights).toEqual([])
  })

  it('停靠中(`clientHeight === 0`)量不到几何 → 答 0、一格不改', () => {
    const port = new FakeScrollPort({ clientHeight: 0 })
    const pad = new TailPad(port)
    expect(pad.requestAbsorb(400)).toBe(0)
    expect(pad.absorbed).toBe(0)
  })

  it('人往上滚:`relax` 按「此刻还需要多少」往下收,缩的是视口下方那一截', () => {
    const { pad } = atBottom()
    pad.requestAbsorb(120)
    expect(pad.absorbed).toBe(120)
    pad.relax(50)
    expect(pad.absorbed).toBe(70)
    pad.relax(500)
    expect(pad.absorbed).toBe(0)
  })

  it('**只减不增**:gap 又变回 0 也不会自己长回去', () => {
    const { pad } = atBottom()
    pad.requestAbsorb(120)
    pad.relax(50)
    pad.relax(0)
    expect(pad.absorbed).toBe(70)
  })

  it('内容又长出来先吃垫块 —— 与人往上滚同一句(gap 变大)', () => {
    const { pad } = atBottom()
    pad.requestAbsorb(120)
    pad.relax(30)
    expect(pad.absorbed).toBe(90)
  })

  it('下一次发送归零(排一帧写,不当场写)', () => {
    const { port, pad } = atBottom()
    pad.requestAbsorb(120)
    expect(port.padHeights).toEqual([120])
    pad.releaseAbsorbed()
    expect(pad.absorbed).toBe(0)
    expect(port.padHeights).toEqual([120])
    pad.flushNow()
    expect(port.padHeights).toEqual([120, 0])
  })

  it('座位在场:申请照样按同一条式子算(座位下一帧才长回来,钳位在这一帧)', () => {
    const port = new FakeScrollPort({ scrollHeight: 1000, clientHeight: 300, scrollTop: 700 })
    port.seat = GEOMETRY
    const pad = new TailPad(port)
    pad.active = true
    pad.landed = true
    const seat = pad.measure()
    pad.flushNow()
    expect(port.padHeights).toEqual([seat])
    pad.requestAbsorb(10)
    expect(pad.height).toBe(seat + 10)
    expect(port.padHeights).toEqual([seat, seat + 10])
    pad.flushNow()
    expect(port.padHeights).toEqual([seat, seat + 10])
  })

  it('换会话 / 座位退役:两个量一起归零', () => {
    const { pad } = atBottom()
    pad.requestAbsorb(120)
    pad.retire()
    expect(pad.absorbed).toBe(0)
    expect(pad.height).toBe(0)
  })
})
