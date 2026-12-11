import { describe, expect, it, vi } from 'vitest'
import { navigateContract, type NavigateContract } from '@onething/contract/navigate'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { currentFacts, startNavigateBridge, type NextNavigateDeps } from './navigate-next'


const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function harness(overrides: Partial<NextNavigateDeps> = {}) {
  const calls: Array<{ name: string; input: unknown }> = []
  const client = {
    commands: {
      hello: vi.fn(async (input: unknown) => { calls.push({ name: 'hello', input }); return { online: 1 } }),
      facts: vi.fn(async (input: unknown) => { calls.push({ name: 'facts', input }); return { ok: true as const } }),
      report: vi.fn(async (input: unknown) => { calls.push({ name: 'report', input }); return { accepted: true } }),
      bye: vi.fn(async (input: unknown) => { calls.push({ name: 'bye', input }); return { ok: true as const } }),
    },
    queries: {},
  } as unknown as ContractClient<NavigateContract>
  let listener: ((payload: unknown) => void) | null = null
  const deps: NextNavigateDeps = {
    client: async () => client,
    stream: () => ({
      onSignal: (name, fn) => {
        if (name === 'navigate.requested') listener = fn
        return () => undefined
      },
      onReady: () => () => undefined,
    }),
    back: async () => ({ target: 'session:prev' }),
    forward: async () => null,
    current: () => ({ region: 'center', leafId: 'leaf-1', target: 'session:now', kind: 'session', title: '现在这条', canBack: true, canForward: false }),
    subscribe: () => () => undefined,
    onReconnect: () => () => undefined,
    ready: async () => undefined,
    clientId: 'c1',
    ...overrides,
  }
  return { calls, deps, requested: (payload: unknown) => listener?.(payload) }
}

describe('navigate 桥', () => {
  it('连上就报到,并立刻报一次事实(带 clientId 与时刻)', async () => {
    const { calls, deps } = harness()
    const stop = startNavigateBridge(deps)
    await flush()
    expect(calls.find((c) => c.name === 'hello')?.input).toEqual({ clientId: 'c1', name: 'desktop', capabilities: ['back', 'forward'] })
    const facts = calls.find((c) => c.name === 'facts')?.input as Record<string, unknown>
    expect(facts).toMatchObject({ clientId: 'c1', target: 'session:now', kind: 'session', title: '现在这条', canBack: true })
    expect(typeof facts.at).toBe('number')
    stop()
  })

  it('点名自己的 requested → 调 back → report 同一份结果;别人的点名不理', async () => {
    const { calls, deps, requested } = harness()
    startNavigateBridge(deps)
    await flush()
    calls.length = 0

    requested({ requestId: 'nav-1', clientId: 'other', goal: 'back' })
    await flush()
    expect(calls.filter((c) => c.name === 'report')).toHaveLength(0)

    requested({ requestId: 'nav-2', clientId: 'c1', goal: 'back' })
    await flush()
    expect(calls.find((c) => c.name === 'report')?.input).toEqual({
      clientId: 'c1',
      requestId: 'nav-2',
      outcome: 'navigated',
      reason: null,
      detail: null,
      target: 'session:prev',
    })
  })

  it('那一头没地方可去 → absent;走不动(抛了)→ refused,绝不悬着', async () => {
    const absent = harness()
    startNavigateBridge(absent.deps)
    await flush()
    absent.requested({ requestId: 'nav-3', clientId: 'c1', goal: 'forward' })
    await flush()
    expect(absent.calls.find((c) => c.name === 'report')?.input).toMatchObject({ outcome: 'absent', target: null })

    const broken = harness({ back: async () => { throw new Error('restore 坏了') } })
    startNavigateBridge(broken.deps)
    await flush()
    broken.requested({ requestId: 'nav-4', clientId: 'c1', goal: 'back' })
    await flush()
    expect(broken.calls.find((c) => c.name === 'report')?.input).toMatchObject({ outcome: 'refused', reason: 'error', detail: 'restore 坏了' })
  })

  it('拆卸时 bye', async () => {
    const { calls, deps } = harness()
    const stop = startNavigateBridge(deps)
    await flush()
    stop()
    await flush()
    expect(calls.find((c) => c.name === 'bye')?.input).toEqual({ clientId: 'c1' })
  })

  it('currentFacts 读的是焦点叶的活动格(这台测试机上树是空的 → 各格都是「没有」,不炸)', () => {
    expect(currentFacts()).toMatchObject({
      region: expect.any(String),
      leafId: expect.any(String),
      target: null,
      kind: null,
      title: null,
      canBack: false,
      canForward: false,
    })
    expect(navigateContract.id).toBe('navigate')
  })
})
