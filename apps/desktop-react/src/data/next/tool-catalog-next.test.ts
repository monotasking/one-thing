import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionContract, ToolCatalogItem } from '@onething/contract/session'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useNotifyStore } from '../../services/notify-store'
import type { ToolCatalog } from '../tool-catalog'
import { fakeStreamFeed } from './__fixtures__/stream-fakes'
import { NextToolCatalog, catalogEntryOf, withLoaded } from './tool-catalog-next'

/**
 * 工具目录接新后端(10-26):`session.tools` 读(只在 `@` 抽屉 / 明细开着时问)、`session.loadTools` 点名加载(乐观记成加载过,
 * 后端不认回滚 + 通知);环境变了、账本记了 `tools/loaded`、流重连都重读。
 *
 * 反证(拆掉即红,10-26 逐条试过):`withLoaded` 不展开集合 →「点名集合,成员也算加载过」红;不认 `tools/loaded` →
 * 「模型自己加载的」红;`active` 不看 →「抽屉没开不问」红。
 */

afterEach(() => {
  cleanup()
  useNotifyStore.setState({ items: [] })
})

const item = (name: string, extra: Partial<ToolCatalogItem> = {}): ToolCatalogItem => ({
  name, kind: 'tool', tier: 'on-demand', description: `${name} 的说明`, origin: 'ext:mcp', members: [], onSurface: false, loaded: false, ...extra,
})

const CATALOG: ToolCatalogItem[] = [
  item('bash', { tier: 'resident', origin: 'core', onSurface: true }),
  item('mcp:echo', { kind: 'set', description: '', members: ['mcp__echo__a', 'mcp__echo__b'] }),
  item('mcp__echo__a'),
  item('mcp__echo__b'),
]

describe('纯判据', () => {
  it('catalogEntryOf:tier → onDemand,其余照搬', () => {
    expect(catalogEntryOf(CATALOG[0])).toEqual({ name: 'bash', kind: 'tool', description: 'bash 的说明', origin: 'core', members: [], onDemand: false, onSurface: true, loaded: false })
    expect(catalogEntryOf(CATALOG[1]).onDemand).toBe(true)
  })

  it('withLoaded:点名集合,集合与它的成员都算加载过;点名一只成员,集合要等成员全加载过;常驻的不动', () => {
    const catalog: ToolCatalog = { loadable: true, items: CATALOG.map(catalogEntryOf) }
    const loaded = (c: ToolCatalog) => c.items.filter((one) => one.loaded).map((one) => one.name)
    expect(loaded(withLoaded(catalog, ['mcp:echo']))).toEqual(['mcp:echo', 'mcp__echo__a', 'mcp__echo__b'])
    const one = withLoaded(catalog, ['mcp__echo__a'])
    expect(loaded(one)).toEqual(['mcp__echo__a'])
    expect(loaded(withLoaded(one, ['mcp__echo__b']))).toEqual(['mcp:echo', 'mcp__echo__a', 'mcp__echo__b'])
    expect(withLoaded(catalog, ['mcp:echo']).items[0]).toBe(catalog.items[0])
  })
})

function setup() {
  const state = { items: CATALOG, fail: undefined as Error | undefined }
  const calls = { tools: 0, load: [] as unknown[] }
  const session = {
    queries: {
      tools: async () => {
        calls.tools += 1
        return { loadable: true, items: state.items }
      },
    },
    commands: {
      loadTools: async (input: { sessionId: string; names: string[] }) => {
        calls.load.push(input)
        if (state.fail) throw state.fail
        state.items = state.items.map((one) => (input.names.includes(one.name) || one.name.startsWith('mcp__') ? { ...one, loaded: true, onSurface: true } : one))
        return { loadedTools: input.names }
      },
    },
  } as unknown as ContractClient<SessionContract>
  const feed = fakeStreamFeed()
  const backend = new NextToolCatalog({ session: async () => session, stream: () => feed.feed })
  const hook = renderHook(({ sessionId, active }) => backend.catalog.useCatalog(sessionId, active), { initialProps: { sessionId: 's', active: false } })
  return { state, calls, feed, backend, hook }
}

describe('NextToolCatalog', () => {
  it('抽屉没开不问;开了问一次;草稿态(空串)答 undefined', async () => {
    const { calls, hook } = setup()
    expect(calls.tools).toBe(0)
    hook.rerender({ sessionId: 's', active: true })
    await waitFor(() => expect(hook.result.current?.items).toHaveLength(4))
    expect(calls.tools).toBe(1)
    hook.rerender({ sessionId: '', active: true })
    expect(hook.result.current).toBeUndefined()
  })

  it('点名加载:乐观先记成加载过,成了重读;后端不认回滚并通知(后端原话)', async () => {
    const { state, calls, backend, hook } = setup()
    hook.rerender({ sessionId: 's', active: true })
    await waitFor(() => expect(hook.result.current).toBeDefined())
    let pending: Promise<unknown> = Promise.resolve()
    act(() => { pending = backend.catalog.load.run({ sessionId: 's', names: ['mcp:echo'] }) })
    expect(hook.result.current?.items.find((one) => one.name === 'mcp:echo')?.loaded).toBe(true)
    await act(async () => { await pending })
    expect(calls.load).toEqual([{ sessionId: 's', names: ['mcp:echo'] }])
    await waitFor(() => expect(hook.result.current?.items.find((one) => one.name === 'mcp__echo__a')?.onSurface).toBe(true))

    state.items = CATALOG
    await act(async () => { await backend.query.get('s').refetch() })
    state.fail = new ContractError('TOOL_NOT_FOUND', '登记表里没有这些工具或工具集合:mcp:gone')
    await act(async () => { await backend.catalog.load.run({ sessionId: 's', names: ['mcp:echo'] }) })
    expect(hook.result.current?.items.find((one) => one.name === 'mcp:echo')?.loaded).toBe(false)
    expect(useNotifyStore.getState().items.map((one) => one.body)).toEqual(['登记表里没有这些工具或工具集合:mcp:gone'])
  })

  it('环境变了、账本记了 tools/loaded(模型自己加载的)、流重连:都重读;别的会话的不重读', async () => {
    const { calls, feed, hook } = setup()
    hook.rerender({ sessionId: 's', active: true })
    await waitFor(() => expect(calls.tools).toBe(1))
    act(() => {
      feed.signal('session.environment-changed', { sessionId: 'other' })
      feed.record('other', 'tools/loaded')
    })
    expect(calls.tools).toBe(1)
    act(() => feed.signal('session.environment-changed', { sessionId: 's' }))
    await waitFor(() => expect(calls.tools).toBe(2))
    act(() => feed.record('s', 'tools/loaded', { names: ['mcp:echo'], by: 'model' }))
    await waitFor(() => expect(calls.tools).toBe(3))
    act(() => feed.ready(false))
    await waitFor(() => expect(calls.tools).toBe(4))
  })
})
