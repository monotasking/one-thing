import { describe, expect, it } from 'vitest'
import type { ComputerActivity } from '@onething/contract/computer'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { ToolDeniedError } from '@onething/backend-next/extension'
import { ComputerActivityFeed, geometryOf, toPixels } from '../computer-activity.js'
import type { ComputerAction, ComputerAppState, ComputerDriver, ComputerElement, ComputerScreenshot } from '../computer-driver.js'
import { ElementMemory } from '../computer-elements.js'
import { ComputerGrants } from '../computer-grants.js'
import { ComputerLease } from '../computer-lease.js'
import { ComputerOperator, type ComputerCaller } from '../computer-operator.js'
import { computerSettingsSchema, type ComputerSettings } from '../computer-settings.js'

/** 一扇窗口在屏幕点 (100, 200),截图一像素 0.5 个点(Retina 上缩一半交给模型的那种)。 */
const shot = (byte: number): ComputerScreenshot => ({ bytes: new Uint8Array([byte]), mime: 'image/png', width: 400, height: 300, pointsPerPixel: 0.5, origin: { x: 100, y: 200 } })

const button = (index: number, label: string): ComputerElement => ({ index, role: 'AXButton', label, secure: false, depth: 0, frame: { x: 120, y: 210, width: 20, height: 10 } })

describe('坐标换算', () => {
  it('屏幕点 → 帧上像素:减去窗口原点,再除以每像素点数', () => {
    expect(toPixels(shot(1), { x: 130, y: 215 })).toEqual({ x: 60, y: 30 })
  })
  it('按元素的动作取元素框的中心;按坐标的取坐标;输入与按键没有作用点', () => {
    const element = button(1, '7')
    expect(geometryOf({ kind: 'click', target: { element: 1 }, button: 'left', count: 1 }, element).point).toEqual({ x: 130, y: 215 })
    expect(geometryOf({ kind: 'scroll', target: { x: 5, y: 6 }, direction: 'down', amount: 3 }, null).point).toEqual({ x: 5, y: 6 })
    expect(geometryOf({ kind: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }, null)).toEqual({ point: { x: 1, y: 2 }, to: { x: 3, y: 4 } })
    expect(geometryOf({ kind: 'type', text: 'hi' }, element).point).toBeNull()
    expect(geometryOf({ kind: 'click', target: { element: 1 }, button: 'left', count: 1 }, { ...element, frame: undefined } as ComputerElement).point).toBeNull()
  })
})

describe('ComputerActivityFeed', () => {
  it('动作之后留一帧、编一个号;动作之前沿用上一帧;取帧答 base64;只留最近几帧', () => {
    const sent: ComputerActivity[] = []
    const feed = new ComputerActivityFeed({ clock: createManualClock(5), emit: (a) => sent.push(a), keep: 2 })
    const look = feed.step({ sessionId: 's', app: 'Calc', phase: 'look', text: '查看 Calc', action: null, element: null, shot: shot(7) })
    const before = feed.step({ sessionId: 's', app: 'Calc', phase: 'before', text: '点「7」', action: { kind: 'click', target: { element: 1 }, button: 'right', count: 2 }, element: button(1, '7') })
    expect(look.frame).toBe(1)
    expect(before).toMatchObject({ seq: 2, frame: 1, size: { width: 400, height: 300 }, point: { x: 60, y: 30 }, box: { x: 40, y: 20, width: 40, height: 20 }, button: 'right', count: 2, at: 5 })
    expect(feed.frame(1)).toMatchObject({ id: 1, mime: 'image/png', data: Buffer.from([7]).toString('base64'), width: 400 })
    feed.step({ sessionId: 's', app: 'Calc', phase: 'after', text: 'x', action: null, element: null, shot: shot(8) })
    feed.step({ sessionId: 's', app: 'Calc', phase: 'after', text: 'x', action: null, element: null, shot: shot(9) })
    expect(feed.frame(1)).toBeNull()
    expect(feed.frame(3)).not.toBeNull()
    expect(sent.map((a) => a.seq)).toEqual([1, 2, 3, 4])
    expect(feed.lastActivity()?.seq).toBe(4)
  })

  it('截图带着挡住窗口的那几块时,这一步原样带上(屏幕点);没有就是空表', () => {
    const feed = new ComputerActivityFeed({ clock: createManualClock(5), emit: () => undefined })
    const covered = feed.step({ sessionId: 's', app: 'Calc', phase: 'look', text: '', action: null, element: null, shot: { ...shot(1), covers: [{ x: 300, y: 200, width: 50, height: 60 }] } })
    expect(covered.covers).toEqual([{ x: 300, y: 200, width: 50, height: 60 }])
    expect(feed.step({ sessionId: 's', app: 'Other', phase: 'look', text: '', action: null, element: null, shot: shot(2) }).covers).toEqual([])
  })

  it('这个 app 还没截过图:frame、size、point 都是 null;别的会话看同一个 app 不借这一帧', () => {
    const feed = new ComputerActivityFeed({ clock: createManualClock(0), emit: () => undefined })
    expect(feed.step({ sessionId: 's', app: 'Calc', phase: 'asking', text: '查看 Calc', action: null, element: null })).toMatchObject({ frame: null, size: null, point: null })
    feed.step({ sessionId: 's', app: 'Calc', phase: 'look', text: '', action: null, element: null, shot: shot(1) })
    expect(feed.step({ sessionId: 't', app: 'Calc', phase: 'before', text: '', action: { kind: 'type', text: 'x'.repeat(80) }, element: null })).toMatchObject({ frame: null, typed: 'x'.repeat(40) })
  })
})

class ShotDriver implements ComputerDriver {
  constructor(private readonly states: ComputerAppState[], private readonly fail = false) {}
  listApps() { return Promise.resolve([]) }
  look() { return Promise.resolve(this.states.shift() ?? { elements: [] }) }
  act() { return this.fail ? Promise.reject(new Error('卡住了')) : Promise.resolve(this.states.shift() ?? null) }
  close() { return Promise.resolve() }
}

function harness(states: ComputerAppState[], fail = false) {
  const settings: ComputerSettings = computerSettingsSchema.parse({})
  const sent: ComputerActivity[] = []
  const feed = new ComputerActivityFeed({ clock: createManualClock(0), emit: (a) => sent.push(a) })
  const operator = new ComputerOperator({
    driver: () => Promise.resolve(new ShotDriver(states, fail)),
    settings: () => settings,
    grants: new ComputerGrants({ settings: () => settings, patch: () => Promise.resolve() }),
    lease: new ComputerLease(createManualClock(0), () => undefined),
    memory: new ElementMemory(),
    log: noopLogger,
    asksWaiting: () => false,
    say: (key) => key,
    activity: feed,
  })
  return { operator, sent, feed }
}

function caller(answers: Array<'allow' | 'deny'>): ComputerCaller {
  return { sessionId: 's', signal: new AbortController().signal, remote: false, ask: async () => { if ((answers.shift() ?? 'deny') === 'deny') throw new ToolDeniedError('user') } }
}

describe('ComputerOperator 发给小窗口的每一步', () => {
  const elements = [button(1, '7'), button(2, 'Send'), button(3, '8'), button(4, '9'), button(5, '0')]

  it('看:先「等你确认」,放行后一帧;动作:等你确认 → 动作之前(画在上一帧上)→ 动作之后(新的一帧带核对)', async () => {
    const { operator, sent } = harness([{ elements, screenshot: shot(1) }, { elements, screenshot: shot(2), effect: { kind: 'changed', note: null } }])
    const c = caller(['allow', 'allow'])
    await operator.look(c, 'Calc', undefined)
    await operator.act(c, 'Calc', { kind: 'click', target: { element: 1 }, button: 'left', count: 1 })
    expect(sent.map((a) => [a.phase, a.frame, a.text])).toEqual([
      ['asking', null, '查看 Calc'],
      ['look', 1, '查看 Calc'],
      ['asking', 1, '点「7」'],
      ['before', 1, '点「7」'],
      ['after', 2, '点「7」'],
    ])
    expect(sent.at(-2)?.point).toEqual({ x: 60, y: 30 })
    expect(sent.at(-1)?.effect).toBe('changed')
  })

  it('敏感动作拒了:等你确认之后是「没做」,驱动不动;驱动出错时是「出错」', async () => {
    const denied = harness([{ elements, screenshot: shot(1) }])
    const c = caller(['allow', 'allow', 'deny'])
    await denied.operator.look(c, 'Calc', undefined)
    await expect(denied.operator.act(c, 'Calc', { kind: 'click', target: { element: 2 }, button: 'left', count: 1 })).rejects.toBeInstanceOf(ToolDeniedError)
    expect(denied.sent.map((a) => a.phase).slice(-3)).toEqual(['asking', 'asking', 'refused'])

    const broken = harness([{ elements, screenshot: shot(1) }], true)
    const d = caller(['allow', 'allow'])
    await broken.operator.look(d, 'Calc', undefined)
    await expect(broken.operator.act(d, 'Calc', { kind: 'click', target: { element: 1 }, button: 'left', count: 1 } satisfies ComputerAction)).rejects.toThrow('卡住了')
    expect(broken.sent.map((a) => a.phase).slice(-2)).toEqual(['before', 'failed'])
  })
})
