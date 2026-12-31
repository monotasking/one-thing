import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { costContract } from '@onething/contract/cost'
import { Client, Transport } from '@onething/client-next/client-next'
import { Sessions } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { ledgerReadsOf } from '../../../session/__tests__/session-world.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { costExtension, summarize } from '../cost-extension.js'

let root: string
let backend: Backend
let fake: FakeProviderExports['provider']
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-cost-'))
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, costExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('花费读数扩展', () => {
  it('每次请求按目录单价记一条 ext/cost/request、发 cost.updated;查询按会话汇总并按用途分桶;单价为零的模型记 0', async () => {
    const signals: unknown[] = []
    backend.signals.on('cost.updated', (payload) => signals.push(payload))
    fake.script([
      { parts: [{ kind: 'text', text: '好' }], usage: { inputTokens: 1_000_000, outputTokens: 500_000 } },
      { parts: [{ kind: 'text', text: '标题' }], usage: { inputTokens: 100_000, outputTokens: 0 } },
    ])
    const session = await backend.sessions.create({ workdir: root, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.send({ text: '你好' })
    await session.idle()
    await backend.host.settled()
    const [turn] = (await session.records()).filter((r) => r.type === 'ext/cost/request')
    expect(turn.data).toMatchObject({ purpose: 'turn', providerId: 'fake', modelId: 'fake-counted', usd: 6, usage: { inputTokens: 1_000_000, outputTokens: 500_000 } })
    expect(signals).toEqual([{ sessionId: session.id, runId: expect.any(String), purpose: 'turn', usd: 6, totalUsd: 6, totalInputTokens: 1_000_000, totalCachedInputTokens: 0 }])

    await backend.models.complete(
      { providerId: 'fake', modelId: 'fake-counted', system: '', messages: [{ id: 'm', role: 'user', content: [{ kind: 'text', text: '起标题' }] }], purpose: 'title' },
      { sessionId: session.id, spaceId: 'default', runId: null, providerId: 'fake', signal: new AbortController().signal, log: backend.log },
    )
    await backend.host.settled()
    const address = backend.address()!
    const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
    const summary = await client.of(costContract).queries.session({ sessionId: session.id })
    expect(summary).toEqual({ usd: 6.3, requests: 2, unpriced: 0, inputTokens: 1_100_000, cachedInputTokens: 0, byPurpose: { turn: { usd: 6, requests: 1 }, title: { usd: 0.3, requests: 1 } } })
    expect((signals.at(-1) as { totalUsd: number }).totalUsd).toBe(6.3)
    await expect(client.of(costContract).queries.session({ sessionId: 'ghost' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })

    const free = await backend.sessions.create({ workdir: root })
    await free.send({ text: '免费' })
    await free.idle()
    await backend.host.settled()
    expect(summarize(await free.records())).toMatchObject({ usd: 0, requests: 1, unpriced: 0, byPurpose: { turn: { usd: 0, requests: 1 } } })
  })

  it('每次请求后的总额与 cost.session 查询都从内存里那份折账的 ext/cost 节点算,不整本读账本、不读盘(大会话每次请求不再整本读一遍)', async () => {
    fake.script([{ parts: [{ kind: 'text', text: '好' }], usage: { inputTokens: 1_000_000, outputTokens: 500_000 } }])
    const session = await backend.sessions.create({ workdir: root, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    const signals: unknown[] = []
    backend.signals.on('cost.updated', (payload) => signals.push(payload))
    const address = backend.address()!
    const wholeReads = vi.spyOn(Sessions.prototype, 'readLedger')
    try {
      const { result, reads } = await ledgerReadsOf(path.join(root, 'store', 'sessions', session.id, 'ledger.jsonl'), async () => {
        await session.send({ text: '你好' })
        await session.idle()
        await backend.host.settled()
        return new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(costContract).queries.session({ sessionId: session.id })
      })
      expect(result).toEqual({ usd: 6, requests: 1, unpriced: 0, inputTokens: 1_000_000, cachedInputTokens: 0, byPurpose: { turn: { usd: 6, requests: 1 } } })
      expect(signals).toEqual([expect.objectContaining({ usd: 6, totalUsd: 6 })])
      expect(reads).toBe(0)
      expect(wholeReads.mock.calls.filter(([, options]) => options?.after === undefined)).toEqual([])
    } finally {
      wholeReads.mockRestore()
    }
  })

  it('缓存命中按命中价、超过长上下文线整笔换档、服务商此刻的时段倍数都算进金额,实际用的四个单价记在记录里', async () => {
    fake.adoptModelList(fake.catalog().map((model) => (model.id === 'fake-counted' ? { ...model, pricePerMillionTokens: { input: 3, output: 6, cacheRead: 0.3, longContext: [{ aboveInputTokens: 500_000, input: 4, output: 8, cacheRead: 0.4 }] } } : model)))
    const peak = vi.spyOn(fake, 'priceMultiplierAt').mockReturnValue(2)
    fake.script([{ parts: [{ kind: 'text', text: '好' }], usage: { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 900_000 } }])
    const session = await backend.sessions.create({ workdir: root, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.send({ text: '你好' })
    await session.idle()
    await backend.host.settled()
    const [record] = (await session.records()).filter((r) => r.type === 'ext/cost/request')
    expect(record.data).toMatchObject({ rates: { input: 8, output: 16, cacheRead: 0.8, cacheWrite: 8 }, usd: expect.closeTo(0.1 * 8 + 0.9 * 0.8 + 0.1 * 16, 9) })
    expect(peak).toHaveBeenCalledWith('fake-counted', expect.any(Number))
    expect(summarize(await session.records())).toMatchObject({ inputTokens: 1_000_000, cachedInputTokens: 900_000 })
  })

  it('目录里的单价是估的(厂商没说、哪都查不到)时不当成零元:usd 为空、进 unpriced', async () => {
    fake.adoptModelList(fake.catalog().map((model) => (model.id === 'fake-counted' ? { ...model, pricePerMillionTokens: { input: 0, output: 0 }, estimated: ['price'] } : model)))
    fake.script([{ parts: [{ kind: 'text', text: '好' }], usage: { inputTokens: 10, outputTokens: 10 } }])
    const session = await backend.sessions.create({ workdir: root, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.send({ text: '你好' })
    await session.idle()
    await backend.host.settled()
    expect(summarize(await session.records())).toMatchObject({ usd: 0, requests: 1, unpriced: 1 })
  })

  it('目录里没有的模型记 usd 为空、进 unpriced', () => {
    const summary = summarize([
      { seq: 1, time: 0, type: 'ext/cost/request', data: { runId: 'r', requestIndex: 0, purpose: 'turn', providerId: 'x', modelId: 'y', usage: { inputTokens: 1, outputTokens: 1 }, usd: null } },
    ] as never)
    expect(summary).toEqual({ usd: 0, requests: 1, unpriced: 1, inputTokens: 1, cachedInputTokens: 0, byPurpose: { turn: { usd: 0, requests: 1 } } })
  })
})
