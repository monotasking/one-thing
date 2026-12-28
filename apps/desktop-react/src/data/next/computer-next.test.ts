import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ComputerContract, ComputerStatus } from '@onething/contract/computer'
import type { SessionContract } from '@onething/contract/session'
import { describe, expect, it } from 'vitest'
import { fakeFeed, tick } from './__fixtures__/settings-fakes'
import { holderOfSignal, NextComputerHolder } from './computer-next'

const status = (holder: ComputerStatus['holder']): ComputerStatus => ({
  enabled: true, miniWindow: true, liveView: true, screenCursor: false, driver: 'auto', activeDriver: 'cua', drivers: [], holder, alwaysView: [], alwaysAct: [], conflicts: [],
})

function rig(first: ComputerStatus | Error) {
  const aborted: string[] = []
  let reads = 0
  const computer = { queries: { status: async () => { reads += 1; if (first instanceof Error) throw first; return { status: first } } } } as unknown as ContractClient<ComputerContract>
  const session = { commands: { abort: async (input: { sessionId: string }) => { aborted.push(input.sessionId); return { aborted: true } } } } as unknown as ContractClient<SessionContract>
  const feed = fakeFeed()
  const holder = new NextComputerHolder({ computer: async () => computer, session: async () => session, stream: () => feed.feed })
  return { holder, feed, aborted, reads: () => reads }
}

describe('正在操控(新后端)', () => {
  it('信号里有会话才算有人在操控;app 缺了就是 null', () => {
    expect(holderOfSignal({ holder: 's1', app: 'Calculator' })).toEqual({ sessionId: 's1', app: 'Calculator', miniWindow: true, screenCursor: false })
    expect(holderOfSignal({ holder: 's1' })).toEqual({ sessionId: 's1', app: null, miniWindow: true, screenCursor: false })
    expect(holderOfSignal({ holder: 's1', app: 'Notes', miniWindow: false, screenCursor: true })).toEqual({ sessionId: 's1', app: 'Notes', miniWindow: false, screenCursor: true })
    expect(holderOfSignal({ holder: null, app: null })).toBeNull()
    expect(holderOfSignal(undefined)).toBeNull()
  })

  it('首读 status,之后跟着信号就地改、不重读;重连后重读', async () => {
    const { holder, feed, reads } = rig(status({ sessionId: 's1', app: 'Notes', since: 1 }))
    await holder.holder.ensure()
    expect(holder.holder.get().data).toEqual({ sessionId: 's1', app: 'Notes', miniWindow: true, screenCursor: false })
    feed.signal('computer.status', { holder: null, app: null })
    expect(holder.holder.get().data).toBeNull()
    feed.signal('computer.status', { holder: 's2', app: 'onething' })
    expect(holder.holder.get().data).toEqual({ sessionId: 's2', app: 'onething', miniWindow: true, screenCursor: false })
    expect(reads()).toBe(1)
    feed.ready(false)
    await holder.holder.ensure()
    await tick()
    expect(reads()).toBe(2)
  })

  it('没装电脑操控扩展时当作没人在操控;停止就是中止那个会话', async () => {
    const { holder, aborted } = rig(new Error('no route'))
    await holder.holder.ensure()
    expect(holder.holder.get().data).toBeNull()
    await holder.stop.run({ sessionId: 's9' })
    expect(aborted).toEqual(['s9'])
  })
})
