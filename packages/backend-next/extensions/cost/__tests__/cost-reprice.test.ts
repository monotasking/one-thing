import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { costContract } from '@onething/contract/cost'
import { Client, Transport } from '@onething/client-next/client-next'
import { createManualClock } from '@onething/backend-next/clock'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { costExtension } from '../cost-extension.js'

const START = Date.parse('2026-10-18T12:00:00Z')
const USAGE = { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 900_000 }
const CACHED_PRICE = { input: 3, output: 6, cacheRead: 0.3 }

let root: string
let backend: Backend
let fake: FakeProviderExports['provider']

async function open(): Promise<void> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, costExtension], defaults: { providerId: 'fake', modelId: 'fake-counted' }, clock: createManualClock(START) })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  fake.adoptModelList(fake.catalog().map((model) => (model.id === 'fake-counted' ? { ...model, pricePerMillionTokens: CACHED_PRICE } : model)))
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-cost-reprice-'))
  await open()
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const cost = () => {
  const address = backend.address()!
  return new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(costContract)
}

const oldRequest = (usd: number | null, purpose = 'turn', modelId = 'fake-counted') => ({ type: 'ext/cost/request' as const, data: { runId: 'r', requestIndex: 0, purpose, providerId: 'fake', modelId, usage: USAGE, usd } })

describe('旧花费按记下的用量重算(cost.reprice)', () => {
  it('没记单价的旧请求按现在的价格重算:会话总额、分桶、按日汇总都换成新数,请求数与 token 不变,原记录一条不改;再跑一次什么都不变', async () => {
    const session = await backend.sessions.create()
    await backend.sessions.appendRecord(session.id, oldRequest(3))
    await backend.sessions.appendRecord(session.id, oldRequest(3))
    await backend.sessions.appendRecord(session.id, oldRequest(null, 'title'))
    await backend.host.settled()
    const before = await cost().queries.usage({ by: 'model' })
    expect(before.total).toMatchObject({ requests: 3, usd: 6, unpriced: 1 })
    const kept = (await session.records()).filter((record) => record.type === 'ext/cost/request')

    const answer = await cost().commands.reprice({})
    expect(answer).toEqual({ sessions: 1, requests: 3, usdBefore: 6, usd: expect.closeTo(1.71, 9), unreadable: 0 })
    await backend.host.settled()

    const summary = await cost().queries.session({ sessionId: session.id })
    expect(summary).toMatchObject({ requests: 3, unpriced: 0, inputTokens: 3_000_000, cachedInputTokens: 2_700_000 })
    expect(summary.usd).toBeCloseTo(1.71, 9)
    expect(summary.byPurpose.turn).toEqual({ requests: 2, usd: expect.closeTo(1.14, 9) })
    expect(summary.byPurpose.title).toEqual({ requests: 1, usd: expect.closeTo(0.57, 9) })
    const after = await cost().queries.usage({ by: 'model' })
    expect(after.total).toEqual({ ...before.total, usd: 1.71, unpriced: 0 })
    expect((await session.records()).filter((record) => record.type === 'ext/cost/request')).toEqual(kept)

    expect(await cost().commands.reprice({})).toEqual({ sessions: 0, requests: 0, usdBefore: 0, usd: 0, unreadable: 0 })
    expect((await cost().queries.usage({ by: 'model' })).total).toEqual(after.total)
  })

  it('已经带着单价的新请求不重算;价格查不到的模型留着原来的数', async () => {
    const session = await backend.sessions.create()
    fake.script([{ parts: [{ kind: 'text', text: '好' }], usage: USAGE }])
    await session.send({ text: '你好' })
    await session.idle()
    await backend.sessions.appendRecord(session.id, oldRequest(3, 'turn', 'gone-model'))
    await backend.host.settled()
    expect(await cost().commands.reprice({})).toEqual({ sessions: 0, requests: 0, usdBefore: 0, usd: 0, unreadable: 0 })
    expect((await cost().queries.session({ sessionId: session.id })).usd).toBeCloseTo(3.57, 9)
  })

  it('删掉的会话也重算:它的花费还算在汇总里', async () => {
    const session = await backend.sessions.create()
    await backend.sessions.appendRecord(session.id, oldRequest(3))
    await backend.host.settled()
    expect((await cost().queries.usage({ by: 'model' })).total.usd).toBe(3)
    await backend.sessions.delete(session.id)
    expect(await cost().commands.reprice({})).toMatchObject({ sessions: 1, requests: 1, usdBefore: 3 })
    await backend.host.settled()
    expect((await cost().queries.usage({ by: 'model' })).total.usd).toBe(0.57)
  })

  it('重算之后删掉 usage.json 重开:从账本重建出的数与重算后逐格相等', async () => {
    const session = await backend.sessions.create()
    await backend.sessions.appendRecord(session.id, oldRequest(3))
    await backend.host.settled()
    await cost().commands.reprice({})
    await backend.host.settled()
    const before = await cost().queries.usage({ by: 'day' })
    await backend.dispose()
    await fs.rm(path.join(root, 'store', 'ext', 'cost', 'derived', 'usage.json'))
    await open()
    expect(await cost().queries.usage({ by: 'day' })).toEqual(before)
  })
})
