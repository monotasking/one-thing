import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backendContract } from '@onething/contract/backend'
import { extensionsContract } from '@onething/contract/extensions'
import { Client, Transport } from '@onething/client-next/client-next'
import { defineExtension } from '@onething/backend-next/extension'
import { assembleBackend, type Backend } from '../../backend.js'
import { fakeProviderExtension } from '../../extensions/fake-provider/fake-provider-extension.js'

let root: string
let backend: Backend | null = null
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-ext-routes-')) })
afterEach(async () => {
  await backend?.dispose()
  backend = null
  await fs.rm(root, { recursive: true, force: true })
})

describe('extensions 契约', () => {
  it('list 每行带档位与熔断账、backend.status 的扩展行同形;enable 内置扩展答 EXTENSION_NOT_DISABLED,没有的答 EXTENSION_NOT_FOUND', async () => {
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
    const client = new Client(new Transport({ baseUrl: backend.address()!.baseUrl, token: backend.address()!.token }))
    const extensions = client.of(extensionsContract)
    const rows = await extensions.queries.list({})
    expect(rows).toEqual([{ id: 'fake-provider', name: '假服务商', provider: true, tier: 'builtin', status: 'active', reason: null, health: { state: 'ok', surfaces: [], reason: null }, replacedBy: null }])
    expect((await client.of(backendContract).queries.status({})).extensions).toEqual(rows)
    await expect(extensions.commands.enable({ id: 'fake-provider' })).rejects.toMatchObject({ code: 'EXTENSION_NOT_DISABLED' })
    await expect(extensions.commands.enable({ id: 'ghost' })).rejects.toMatchObject({ code: 'EXTENSION_NOT_FOUND' })
  })

  it('内置扩展的路由经真 HTTP 面连答 3 次 500:第 4 次答 EXTENSION_UNAVAILABLE 不进路由,extension.health 信号发出,扩展照旧 active', async () => {
    const calls = { route: 0 }
    const broken = defineExtension({
      manifest: { id: 'broken-route', name: 'broken-route', version: '0', description: '挂一条总是抛错的路由' },
      activate(api) {
        const routes = new Hono()
        routes.post('/api/broken-route/go', () => { calls.route += 1; throw new Error('炸了') })
        api.http.mount(routes)
      },
    })
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, broken], defaults: { providerId: 'fake', modelId: 'fake-1' } })
    const signals: unknown[] = []
    backend.signals.on('extension.health', (payload) => { signals.push(payload) })
    const client = new Client(new Transport({ baseUrl: backend.address()!.baseUrl, token: backend.address()!.token }))
    for (let i = 0; i < 3; i++) await expect(client.transport.call('broken-route', 'go', {})).rejects.toMatchObject({ code: 'INTERNAL' })
    await expect(client.transport.call('broken-route', 'go', {})).rejects.toMatchObject({ code: 'EXTENSION_UNAVAILABLE' })
    expect(calls.route).toBe(3)
    expect(signals).toEqual([{ id: 'broken-route', tier: 'builtin', change: 'shorted', surface: 'http', until: expect.any(Number), reason: expect.stringMatching(/http 连续失败 3 次.*炸了/) }])
    const row = (await client.of(extensionsContract).queries.list({})).find((r) => r.id === 'broken-route')
    expect(row).toMatchObject({ name: 'broken-route', provider: false, status: 'active', health: { state: 'degraded', surfaces: [{ surface: 'http', failures: 3 }] } })
  })

  it('timings 经真 HTTP 面答宿主累计的耗时:没跑过是空表,跑过一次 observe 多一行,形状与契约一致', async () => {
    const watcher = defineExtension({
      manifest: { id: 'settle-watcher', name: 'settle-watcher', version: '0', description: '只看 settle' },
      activate(api) { api.stages.observe('settle', () => undefined) },
    })
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, watcher], defaults: { providerId: 'fake', modelId: 'fake-1' } })
    const client = new Client(new Transport({ baseUrl: backend.address()!.baseUrl, token: backend.address()!.token }))
    const extensions = client.of(extensionsContract)
    expect(await extensions.queries.timings({})).toEqual([])
    backend.host.observe('settle', { runId: 'r1', outcome: 'completed', lastAssistantText: null, usage: { inputTokens: 0, outputTokens: 0 }, requests: 1 }, { sessionId: 's', spaceId: 'default', runId: 'r1', providerId: 'p', signal: new AbortController().signal, log: backend.log })
    await backend.host.settled()
    const rows = await extensions.queries.timings({})
    expect(rows).toEqual([expect.objectContaining({ id: 'settle-watcher', surface: 'observe:settle', budgetMs: 5_000, calls: 1, overBudget: 0 })])
    expect(extensionsContract.queries.timings.output.parse(rows)).toEqual(rows)
  })
})
