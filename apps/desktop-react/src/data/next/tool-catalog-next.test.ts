import type { ContractClient } from '@onething/client-next/client-next-client'
import type { McpContract, McpServerCard } from '@onething/contract/mcp'
import type { SessionContract, ToolCatalogItem } from '@onething/contract/session'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeStreamFeed } from './__fixtures__/stream-fakes'
import { NextToolCatalog, connectorsOf } from './tool-catalog-next'


afterEach(cleanup)

const BASH: ToolCatalogItem = { name: 'bash', description: '跑命令', origin: 'core', onSurface: true }
const server = (id: string, extra: Partial<McpServerCard> = {}): McpServerCard => ({ id, name: id, enabled: true, status: 'connected', error: null, tools: ['a', 'b'], ...extra })

describe('connectorsOf', () => {
  it('只列连上的;这条会话的工具面上没有 bash 就一台都不列', () => {
    const servers = [server('gh', { name: 'GitHub' }), server('off', { status: 'disabled' }), server('down', { status: 'disconnected' })]
    expect(connectorsOf([BASH], servers)).toEqual([{ id: 'gh', name: 'GitHub', actions: 2 }])
    expect(connectorsOf([{ ...BASH, onSurface: false }], servers)).toEqual([])
    expect(connectorsOf([], servers)).toEqual([])
  })
})

function setup({ mcp = true } = {}) {
  const calls = { tools: 0 }
  const session = { queries: { tools: async () => { calls.tools += 1; return { items: [BASH] } } } } as unknown as ContractClient<SessionContract>
  const servers = { queries: { servers: async () => ({ servers: [server('echo')] }) } } as unknown as ContractClient<McpContract>
  const feed = fakeStreamFeed()
  const backend = new NextToolCatalog({ session: async () => session, mcp: () => (mcp ? Promise.resolve(servers) : null), stream: () => feed.feed })
  const hook = renderHook(({ sessionId, active }) => backend.catalog.useCatalog(sessionId, active), { initialProps: { sessionId: 's', active: false } })
  return { calls, feed, hook }
}

describe('NextToolCatalog', () => {
  it('抽屉没开不问;开了问一次;草稿态(空串)答 undefined', async () => {
    const { calls, hook } = setup()
    expect(calls.tools).toBe(0)
    hook.rerender({ sessionId: 's', active: true })
    await waitFor(() => expect(hook.result.current).toEqual({ items: [BASH], connectors: [{ id: 'echo', name: 'echo', actions: 2 }] }))
    expect(calls.tools).toBe(1)
    hook.rerender({ sessionId: '', active: true })
    expect(hook.result.current).toBeUndefined()
  })

  it('后端没有 mcp 这份契约:目录照答,连接器是空的', async () => {
    const { hook } = setup({ mcp: false })
    hook.rerender({ sessionId: 's', active: true })
    await waitFor(() => expect(hook.result.current).toEqual({ items: [BASH], connectors: [] }))
  })

  it('环境变了、连接器状态变了、流重连:都重读;别的会话的不重读', async () => {
    const { calls, feed, hook } = setup()
    hook.rerender({ sessionId: 's', active: true })
    await waitFor(() => expect(calls.tools).toBe(1))
    act(() => feed.signal('task.changed', { id: 'other' }))
    expect(calls.tools).toBe(1)
    act(() => feed.signal('task.changed', { id: 's' }))
    await waitFor(() => expect(calls.tools).toBe(2))
    act(() => feed.signal('mcp.status', { id: 'echo', status: 'disconnected', error: '断了' }))
    await waitFor(() => expect(calls.tools).toBe(3))
    act(() => feed.ready(false))
    await waitFor(() => expect(calls.tools).toBe(4))
  })
})
