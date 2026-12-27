import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ComputerContract, ComputerFrame } from '@onething/contract/computer'
import type { PermissionCard, SessionContract } from '@onething/contract/session'
import { describe, expect, it } from 'vitest'
import { step } from '../../computer-mini/__tests__/activity-fixture'
import { fakeFeed, tick } from './__fixtures__/settings-fakes'
import { MiniSource } from './computer-mini-next'

const card = (effects: string[], requestId = 'p1'): PermissionCard => ({ sessionId: 's', runId: 'r', requestId, toolCallId: null, title: '在 Calc 里点「发送」(发送)', effects, alwaysLabel: null })

function rig(options: { cards?: PermissionCard[]; last?: ReturnType<typeof step> | null } = {}) {
  const calls: string[] = []
  const frame = (id: number): ComputerFrame => ({ id, sessionId: 's', app: 'Calc', mime: 'image/png', data: 'AA==', width: 400, height: 300, origin: { x: 100, y: 50 }, pointsPerPixel: 0.5, live: id >= 50 })
  const renew: Array<() => void> = []
  const computer = {
    commands: {
      live: async ({ on }: { on: boolean }) => { calls.push(`live:${on}`); return { running: on, reason: null } },
    },
    queries: {
      status: async () => ({ status: { holder: { sessionId: 's', app: 'Calc', since: 0 } } }),
      activity: async () => ({ activity: options.last ?? null }),
      frame: async ({ id }: { id: number }) => { calls.push(`frame:${id}`); return { frame: id > 100 ? null : frame(id) } },
    },
  } as unknown as ContractClient<ComputerContract>
  const session = {
    queries: {
      pendingPermissions: async () => { calls.push('pending'); return options.cards ?? [] },
      page: async () => ({ fold: { meta: { title: '整理备忘录' } } }),
    },
    commands: {
      respondPermission: async (input: { requestId: string; decision: string }) => { calls.push(`answer:${input.requestId}:${input.decision}`); return { answered: true } },
      abort: async (input: { sessionId: string }) => { calls.push(`abort:${input.sessionId}`); return { aborted: true } },
    },
  } as unknown as ContractClient<SessionContract>
  const feed = fakeFeed()
  const released: string[] = []
  const source = new MiniSource({ computer: async () => computer, session: async () => session, stream: () => feed.feed, toUrl: (f) => `blob:${f.id}`, release: (url) => released.push(url), every: (run) => { renew.push(run); return () => renew.splice(0) } })
  return { source, feed, calls, released, renew }
}

describe('操控小窗口的数据', () => {
  it('首读谁占着、最近那一步与会话标题;之后跟着信号一步一步走,新的一帧才取图、旧图还掉', async () => {
    const { source, feed, calls, released } = rig({ last: step({ seq: 3, phase: 'after', frame: 1 }) })
    source.start()
    await tick(); await tick()
    expect(source.state).toMatchObject({ holder: { sessionId: 's', app: 'Calc' }, title: '整理备忘录', frame: { id: 1, url: 'blob:1' }, cursor: { x: 40, y: 30 } })
    feed.signal('computer.activity', step({ seq: 4, phase: 'before', frame: 1, point: { x: 80, y: 60 } }))
    await tick()
    expect(calls.filter((c) => c.startsWith('frame'))).toEqual(['frame:1'])
    expect(source.state.cursor).toEqual({ x: 80, y: 60 })
    feed.signal('computer.activity', step({ seq: 5, phase: 'after', frame: 2, point: null, action: 'type' }))
    await tick(); await tick()
    expect(source.state.frame?.id).toBe(2)
    expect(source.state.cursor).toEqual({ x: 80, y: 60 })
    expect(released).toEqual(['blob:1'])
  })

  it('晚到的旧信号丢掉;不合契约的信号不认', async () => {
    const { source, feed } = rig()
    source.start()
    await tick()
    feed.signal('computer.activity', step({ seq: 9 }))
    feed.signal('computer.activity', step({ seq: 8, text: '旧的' }))
    feed.signal('computer.activity', { seq: 10 })
    expect(source.state.activity?.seq).toBe(9)
  })

  it('等你确认:读那个会话的待答卡,只认电脑操控那几种;「允许」答的是同一张卡,答完卡就收', async () => {
    const { source, feed, calls } = rig({ cards: [card(['computer_consequential'], 'p1'), card(['fs_write'], 'p2')] })
    source.start()
    await tick()
    feed.signal('computer.activity', step({ seq: 2, phase: 'asking' }))
    await tick(); await tick()
    expect(source.state.ask?.requestId).toBe('p1')
    await source.answer('allow')
    expect(calls).toContain('answer:p1:allow')
    expect(source.state.ask).toBeNull()
    feed.signal('computer.activity', step({ seq: 3, phase: 'asking' }))
    await tick(); await tick()
    feed.signal('computer.activity', step({ seq: 4, phase: 'refused' }))
    expect(source.state.ask).toBeNull()
  })

  it('停止:中止占着电脑的那一轮;没人占着之后标题栏的会话也跟着清', async () => {
    const { source, feed, calls } = rig()
    source.start()
    await tick(); await tick()
    await source.stop()
    expect(calls).toContain('abort:s')
    feed.signal('computer.status', { holder: null, app: null })
    expect(source.state.holder).toBeNull()
  })

  it('实时画面:开着时说 live on 并定时再说,跟着 computer.live 换上更新的一帧;下一步指着旧帧时不往回换;关掉说 live off', async () => {
    const { source, feed, calls, renew } = rig({ last: step({ seq: 3, phase: 'after', frame: 1 }) })
    source.start()
    await tick(); await tick()
    expect(calls.filter((c) => c === 'live:true').length).toBeGreaterThanOrEqual(1)
    expect(renew).toHaveLength(1)
    renew[0]?.()
    await tick()
    expect(calls.filter((c) => c === 'live:true').length).toBeGreaterThanOrEqual(2)
    feed.signal('computer.live', { frame: 50, sessionId: 's', app: 'Calc' })
    await tick(); await tick()
    expect(source.state.frame).toMatchObject({ id: 50, live: true, geometry: { origin: { x: 100, y: 50 }, pointsPerPixel: 0.5 } })
    feed.signal('computer.live', { frame: 51, sessionId: 'other', app: 'Calc' })
    feed.signal('computer.activity', step({ seq: 4, phase: 'before', frame: 1, point: { x: 80, y: 60 } }))
    await tick(); await tick()
    expect(source.state.frame?.id).toBe(50)
    expect(source.state.activity?.seq).toBe(4)
    expect(calls).not.toContain('frame:51')
    source.close()
    await tick()
    expect(calls.at(-1)).toBe('live:false')
    expect(renew).toHaveLength(0)
  })
})
