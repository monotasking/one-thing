import { afterEach, describe, expect, it } from 'vitest'
import type { CredentialCard } from '@onething/contract/credentials'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { fakeKeyedExtension } from '../fake-keyed-extension.js'
import { FAKE_KEYED_MODEL_ID, FAKE_KEYED_PROVIDER_ID, fakeKeyedAnswer } from '../fake-keyed-provider.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const MINUTE = 60_000

async function open(): Promise<World> {
  world = await buildWorld({ extensions: [fakeKeyedExtension] })
  return world
}

async function addKeys(w: World, ...secrets: string[]): Promise<string[]> {
  const ids: string[] = []
  for (const secret of secrets) ids.push((await w.credentials.of('default').add({ providerId: FAKE_KEYED_PROVIDER_ID, secret })).id)
  return ids
}

async function ask(w: World, text: string): Promise<{ outcome: string | undefined; answer: string; error: string | null }> {
  const session = await w.sessions.create({ settings: { model: { providerId: FAKE_KEYED_PROVIDER_ID, modelId: FAKE_KEYED_MODEL_ID } } })
  await session.send({ text })
  const result = await session.idle()
  const assistant = session.fold().messages.find((message) => message.role === 'assistant')
  const answer = assistant?.role === 'assistant' ? assistant.parts.map((part) => (part.kind === 'text' && typeof part.content === 'string' ? part.content : '')).join('') : ''
  const failure = (await session.records()).find((record) => record.type === 'request/error')
  return { outcome: result?.outcome, answer, error: failure?.type === 'request/error' ? failure.data.error.message : null }
}

async function cards(w: World): Promise<CredentialCard[]> {
  return (await w.credentials.list('default')).filter((card) => card.kind !== 'secret' && card.providerId === FAKE_KEYED_PROVIDER_ID)
}

const health = (list: readonly CredentialCard[]) => list.map((card) => (card.kind === 'secret' ? null : { inUse: card.inUse, fault: card.failure?.fault ?? null }))

describe('钥匙出错自动换下一把(fake-keyed:OpenAI Chat 协议 + 进程内假 fetch)', () => {
  it('第一把额度用完:这一轮照样答出来(第二把答的)、第一把记下「额度用完」与时刻、「正在用」挪到第二把;下一轮直接从第二把开始;一小时后第一把回到最前再试一次', async () => {
    const w = await open()
    const [quota, ok] = await addKeys(w, 'sk-fake-quota-0001', 'sk-fake-ok-0002')
    expect(health(await cards(w))).toEqual([{ inUse: true, fault: null }, { inUse: false, fault: null }])
    expect(await ask(w, '你好')).toEqual({ outcome: 'completed', answer: fakeKeyedAnswer('sk-fake-ok-0002', '你好'), error: null })
    const afterFirst = await cards(w)
    expect(health(afterFirst)).toEqual([{ inUse: false, fault: 'quota' }, { inUse: true, fault: null }])
    expect(afterFirst[0]).toMatchObject({ id: quota, failure: { fault: 'quota', at: w.clock.now(), retryAt: w.clock.now() + 60 * MINUTE } })
    const failedAt = w.clock.now()
    w.clock.advance(5 * MINUTE)
    expect((await ask(w, '第二轮')).answer).toBe(fakeKeyedAnswer('sk-fake-ok-0002', '第二轮'))
    expect((await cards(w))[0]).toMatchObject({ failure: { at: failedAt } })
    w.clock.advance(60 * MINUTE)
    expect(health(await cards(w))).toEqual([{ inUse: true, fault: 'quota' }, { inUse: false, fault: null }])
    expect((await ask(w, '一小时后')).answer).toBe(fakeKeyedAnswer('sk-fake-ok-0002', '一小时后'))
    expect((await cards(w))[0]).toMatchObject({ failure: { fault: 'quota', at: w.clock.now() } })
    expect((await cards(w)).map((card) => card.id)).toEqual([quota, ok])
  })

  it('钥匙无效(401)、被拒(403)、被限流(429 rate_limit_exceeded)都换下一把;无效与被拒的一直排在最后,限流的一分钟后回来', async () => {
    const w = await open()
    await addKeys(w, 'sk-fake-invalid-0001', 'sk-fake-forbidden-0002', 'sk-fake-limited-0003', 'sk-fake-ok-0004')
    expect((await ask(w, '问')).answer).toBe(fakeKeyedAnswer('sk-fake-ok-0004', '问'))
    expect(health(await cards(w))).toEqual([{ inUse: false, fault: 'invalid' }, { inUse: false, fault: 'forbidden' }, { inUse: false, fault: 'rate-limited' }, { inUse: true, fault: null }])
    expect((await cards(w)).map((card) => (card.kind === 'secret' ? null : card.failure?.retryAt ?? null))).toEqual([null, null, w.clock.now() + MINUTE, null])
    w.clock.advance(MINUTE)
    expect(health(await cards(w)).map((one) => one?.inUse)).toEqual([false, false, true, false])
  })

  it('不是钥匙的问题(503)不换:错原样交给这一轮,哪一把都不记;第二把一次都没用上', async () => {
    const w = await open()
    await addKeys(w, 'sk-fake-down-0001', 'sk-fake-ok-0002')
    const outcome = await ask(w, '问')
    expect(outcome.outcome).toBe('failed')
    expect(outcome.error).toContain('503')
    expect(outcome.answer).toBe('')
    expect(health(await cards(w))).toEqual([{ inUse: true, fault: null }, { inUse: false, fault: null }])
  })

  it('流已经吐了字之后报额度用完:不换(同一轮不出两段回答),错交给这一轮、这一把记下额度用完;下一轮从第二把开始', async () => {
    const w = await open()
    await addKeys(w, 'sk-fake-midway-0001', 'sk-fake-ok-0002')
    const outcome = await ask(w, '问')
    expect(outcome.outcome).toBe('failed')
    expect(outcome.answer).toBe(fakeKeyedAnswer('sk-fake-midway-0001', '问').slice(0, 4))
    expect(health(await cards(w))).toEqual([{ inUse: false, fault: 'quota' }, { inUse: true, fault: null }])
    expect((await ask(w, '再问')).answer).toBe(fakeKeyedAnswer('sk-fake-ok-0002', '再问'))
  })

  it('全部失败:每一把都试过、都记下,交给这一轮的是最后那一把的错', async () => {
    const w = await open()
    await addKeys(w, 'sk-fake-quota-0001', 'sk-fake-invalid-0002')
    const outcome = await ask(w, '问')
    expect(outcome.outcome).toBe('failed')
    expect(outcome.error).toContain('401')
    expect(health(await cards(w))).toEqual([{ inUse: true, fault: 'quota' }, { inUse: false, fault: 'invalid' }])
  })

  it('改钥匙的值:出错的那一把换成好的值 → 记录清掉、它回到最前、下一轮用的是新值;挪先后:「正在用」跟着挪', async () => {
    const w = await open()
    const [first, second] = await addKeys(w, 'sk-fake-quota-0001', 'sk-fake-ok-0002')
    await ask(w, '问')
    expect(health(await cards(w))).toEqual([{ inUse: false, fault: 'quota' }, { inUse: true, fault: null }])
    await w.credentials.update('default', first!, { secret: 'sk-fake-ok-0003' })
    expect(health(await cards(w))).toEqual([{ inUse: true, fault: null }, { inUse: false, fault: null }])
    expect((await ask(w, '新值')).answer).toBe(fakeKeyedAnswer('sk-fake-ok-0003', '新值'))
    await w.credentials.move('default', first!, 1)
    expect((await cards(w)).map((card) => [card.id, card.kind !== 'secret' && card.inUse])).toEqual([[second, true], [first, false]])
    expect((await ask(w, '挪了')).answer).toBe(fakeKeyedAnswer('sk-fake-ok-0002', '挪了'))
  })

  it('池子里一把都没有:答 401「没有配置」,不涉及换钥匙', async () => {
    const w = await open()
    const outcome = await ask(w, '问')
    expect(outcome.outcome).toBe('failed')
    expect(outcome.error).toContain('没有配置这家服务商的 API 钥匙')
  })
})
