import type { ContractClient } from '@onething/client-next/client-next-client'
import type { McpContract, McpServerCard } from '@onething/contract/mcp'
import { describe, expect, it } from 'vitest'
import { emptyConnectorDraft } from '../mcp-connectors-model'
import { fakeFeed, fakeSettings } from './__fixtures__/settings-fakes'
import { connectorIdFor, connectorRowOf, NextConnectorsBackend, serversOf, type NextMcpServer } from './mcp-connectors-next'

/**
 * 连接器页接新后端(S4-c):设置 `mcp` 一节 + 契约 `mcp` 的卡片摆成页面那一形;写一律「现读 → 合一台 → 整列写回」。
 *
 * 反证(拆掉即红,10-25 逐条试过):`ask` 不从 `approval` 摆 →「列表」那条红;新建不从名字拼 id(随机串)→「新建」那条红;
 * 写回不带着原来那台多出来的格(`headers`)→「编辑」那条红。
 */

function fakeMcp(cards: McpServerCard[]) {
  const calls = { reconnect: [] as unknown[] }
  const mcp = {
    queries: { servers: async () => ({ servers: cards }) },
    commands: {
      reconnect: async (input: { id: string }) => {
        calls.reconnect.push(input)
        return { server: cards.find((card) => card.id === input.id) }
      },
    },
  } as unknown as ContractClient<McpContract>
  return { calls, mcp }
}

const stdio = (id: string, patch: Partial<NextMcpServer> = {}): NextMcpServer => ({ id, enabled: true, approval: 'ask', transport: 'stdio', command: 'node', args: ['s.js'], ...patch })

function backendWith(servers: NextMcpServer[], cards: McpServerCard[] = []) {
  const store = fakeSettings({ mcp: { value: { servers } } })
  const { mcp, calls } = fakeMcp(cards)
  const feed = fakeFeed()
  const backend = new NextConnectorsBackend({ settings: async () => store.settings, mcp: async () => mcp, stream: () => feed.feed })
  return { backend, store, calls, feed }
}

describe('NextConnectorsBackend', () => {
  it('列表:设置里每台一行,状态与工具数来自卡片;断开带原因摆成「连接失败」;关着的一律未连接;approval 摆成 ask', async () => {
    const { backend } = backendWith(
      [stdio('b', { name: 'Beta', approval: 'auto' }), stdio('a', { name: 'Alpha' }), stdio('c', { enabled: false }), stdio('d')],
      [
        { id: 'a', name: 'Alpha', enabled: true, status: 'connected', error: null, tools: ['mcp__a__x', 'mcp__a__y'] },
        { id: 'b', name: 'Beta', enabled: true, status: 'disconnected', error: '进程退出了', tools: [] },
        { id: 'c', name: 'c', enabled: false, status: 'disabled', error: null, tools: [] },
      ],
    )
    const rows = await backend.list()
    expect(rows.map((row) => [row.id, row.status, row.toolCount, row.ask, row.error ?? null])).toEqual([
      ['a', 'connected', 2, true, null],
      ['b', 'error', 0, false, '进程退出了'],
      ['c', 'disconnected', 0, true, null],
      ['d', 'connecting', 0, true, null],
    ])
    expect(rows[0]!.config).toMatchObject({ id: 'a', name: 'Alpha', transport: 'stdio', command: 'node', args: ['s.js'] })
  })

  it('新建:从名字拼一个读得懂的 id(撞了加 -2),缺省先问;接法只有本地命令与 HTTP,不认识本机已知服务,没有登出', async () => {
    const { backend, store } = backendWith([stdio('github')])
    await backend.save({ ...emptyConnectorDraft(), name: 'GitHub', commandLine: 'npx -y gh-mcp --flag', env: 'TOKEN=x' }, undefined)
    const servers = serversOf(store.sections.mcp!.value)
    expect(servers.map((server) => server.id)).toEqual(['github', 'github-2'])
    expect(servers[1]).toMatchObject({ name: 'GitHub', enabled: true, approval: 'ask', transport: 'stdio', command: 'npx', args: ['-y', 'gh-mcp', '--flag'], env: { TOKEN: 'x' } })
    expect(backend.transports).toEqual(['stdio', 'http'])
    expect(backend.knownServers).toBe(false)
    expect((backend as { logout?: unknown }).logout).toBeUndefined()
    expect(connectorIdFor('本机文件', [])).toBe('connector')
    expect(connectorIdFor('My Files!', ['my-files'])).toBe('my-files-2')
  })

  it('编辑:命令行留空保持原样,环境变量留空保持原样,approval 与原来那台多出来的格都留着', async () => {
    const http = { id: 'remote', name: 'Remote', enabled: true, approval: 'auto', transport: 'http', url: 'https://a.example/mcp', headers: { Authorization: 'Bearer t' } } satisfies NextMcpServer
    const { backend, store } = backendWith([stdio('local', { env: { K: 'v' }, cwd: '/w' }), http])
    const rows = await backend.list()
    const local = rows.find((row) => row.id === 'local')!
    await backend.save({ id: 'local', name: '本机', transport: 'stdio', commandLine: '', cwd: '', env: '', url: '' }, local)
    const remote = rows.find((row) => row.id === 'remote')!
    await backend.save({ id: 'remote', name: 'Remote 2', transport: 'http', commandLine: '', cwd: '', env: '', url: 'https://b.example/mcp' }, remote)
    const servers = serversOf(store.sections.mcp!.value)
    expect(servers[0]).toMatchObject({ id: 'local', name: '本机', command: 'node', args: ['s.js'], env: { K: 'v' }, cwd: '/w', approval: 'ask' })
    expect(servers[1]).toMatchObject({ id: 'remote', name: 'Remote 2', url: 'https://b.example/mcp', headers: { Authorization: 'Bearer t' }, approval: 'auto' })
  })

  it('开关、先问我、删除都现读再整列写回:别人刚加进设置的那一台不会被盖掉', async () => {
    const { backend, store } = backendWith([stdio('a'), stdio('b')])
    const [a] = await backend.list()
    store.sections.mcp!.value = { servers: [...serversOf(store.sections.mcp!.value), stdio('late')] }
    await backend.setAsk!(a!, false)
    await backend.setEnabled(a!, false)
    expect(serversOf(store.sections.mcp!.value).map((server) => [server.id, server.approval, server.enabled])).toEqual([
      ['a', 'auto', false],
      ['b', 'ask', true],
      ['late', 'ask', true],
    ])
    await backend.remove('b')
    expect(serversOf(store.sections.mcp!.value).map((server) => server.id)).toEqual(['a', 'late'])
    const before = store.calls.patch.length
    await backend.remove('gone')
    expect(store.calls.patch.length).toBe(before)
  })

  it('重连调 mcp.reconnect;推送:mcp.status、settings.changed 里 mcp 那一节、流重新接上,各叫一次', async () => {
    const { backend, calls, feed } = backendWith([stdio('a')])
    await backend.reconnect('a')
    expect(calls.reconnect).toEqual([{ id: 'a' }])
    const seen: string[] = []
    const off = backend.watch((() => seen.push('change')))
    feed.signal('mcp.status', { id: 'a', status: 'connected', error: null })
    feed.signal('settings.changed', { id: 'translate', keys: ['enabled'], spaceId: null })
    feed.signal('settings.changed', { id: 'mcp', keys: ['servers'], spaceId: null })
    feed.ready(true)
    feed.ready(false)
    expect(seen).toEqual(['change', 'change', 'change'])
    off()
    expect(feed.listeners()).toBe(0)
  })

  it('connectorRowOf:http 那一台带地址;卡片缺席且开着 = 连接中', () => {
    const row = connectorRowOf({ id: 'h', enabled: true, approval: 'ask', transport: 'http', url: 'https://x/mcp' }, undefined)
    expect(row).toMatchObject({ id: 'h', name: 'h', status: 'connecting', url: 'https://x/mcp', ask: true, toolCount: 0 })
  })
})
