import { afterEach, describe, expect, it } from 'vitest'
import type { Compact, StageAnswer, View } from '@onething/contract/stages'
import { defineExtension, type AnswerFn, type ExtensionApi } from '@onething/backend-next/extension'
import { buildWorld, type World } from './session-world.js'

let world: World
afterEach(async () => { await world.dispose() })

const keeper = (id: string, options: { at?: number | null }, answer: AnswerFn<'compact'>, more: (api: ExtensionApi) => void = () => undefined) => defineExtension({
  manifest: { id, name: `名字-${id}`, version: '0', description: '' },
  activate: (api) => { api.stages.answer('compact', options, answer); more(api) },
})

const lastAnswerOf = (asked: Compact): string => asked.landable.at(-1) ?? ''
const summarise = (summary: string): AnswerFn<'compact'> => (asked): StageAnswer<'compact'> | undefined => (asked.landable.length === 0 ? undefined : { throughMessageId: lastAnswerOf(asked), summary })
const started = async (extensions: Parameters<typeof buildWorld>[0]) => {
  world = await buildWorld(extensions)
  return world.sessions.create({ workdir: world.workdir })
}
type Started = Awaited<ReturnType<typeof started>>
const say = async (session: Started, text: string) => { await session.send({ text }); return session.idle() }
const compactions = async (session: Started) => (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => r.data)
const errorOf = async (session: Started) => ((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data as { error?: { message: string } }).error?.message
const sentTexts = () => world.fake.requests.at(-1)?.messages.filter((m) => m.role !== 'system').map((m) => (m.content[0]?.kind === 'text' ? m.content[0].text : ''))

describe('compact 时机', () => {
  it('一步只问一个:后启用的那只负责,别的不叫;它停用之后自动换回前一只', async () => {
    const session = await started({ extensions: [keeper('first', { at: 0 }, summarise('甲压的')), keeper('second', { at: 0 }, summarise('乙压的'))] })
    await say(session, '一')
    await say(session, '二')
    expect(await compactions(session)).toMatchObject([{ summary: '乙压的', by: 'ext:second' }])
    await world.host.deactivate('second')
    await say(session, '三')
    expect((await compactions(session)).at(-1)).toMatchObject({ summary: '甲压的', by: 'ext:first' })
  })

  it('给出实际要用的模型、窗口、用量与能落的位置;能落的位置不含这一轮的用户消息', async () => {
    const seen: Compact[] = []
    const session = await started({ extensions: [keeper('look', { at: 0 }, (asked) => { seen.push(asked) })] })
    await say(session, '一')
    await say(session, '二')
    const { providerId, modelId } = session.task().settings
    const last = seen.at(-1)!
    expect(last).toMatchObject({ trigger: 'auto', providerId, modelId })
    expect(last.usedTokens).toBeGreaterThan(0)
    expect(last.contextWindow).toBeGreaterThan(last.usedTokens)
    const ids = session.fold().messages.map((m) => m.id)
    expect(last.landable).toEqual(ids.slice(0, 2))
  })

  it('什么都不交:历史原样发、什么都不记;用量没到线、或 at 写 null,根本不叫', async () => {
    const asks = { zero: 0, high: 0 }
    const session = await started({ extensions: [keeper('high', { at: 0.99 }, () => { asks.high += 1 }), keeper('zero', { at: 0 }, () => { asks.zero += 1 })] })
    await say(session, '一')
    await say(session, '二')
    expect(asks).toEqual({ zero: 2, high: 0 })
    expect(sentTexts()).toEqual(['一', 'echo(1): 一', '二'])
    expect(await compactions(session)).toEqual([])
    await world.host.deactivate('zero')
    await say(session, '三')
    expect(asks).toEqual({ zero: 2, high: 0 })
  })

  it('不写选项就是到窗口的 80% 才叫', async () => {
    const asks = { count: 0 }
    const session = await started({ extensions: [defineExtension({ manifest: { id: 'plain', name: '缺省', version: '0', description: '' }, activate: (api) => { api.stages.answer('compact', (asked) => { asks.count += 1; expect(asked.usedTokens).toBeGreaterThanOrEqual(asked.contextWindow * 0.8) }) } })] })
    await say(session, '短')
    expect(asks.count).toBe(0)
    await say(session, 'x'.repeat(200_000))
    expect(asks.count).toBe(1)
  })

  it('at: null 从不自动叫,手动照样叫;手动压成记 reason manual', async () => {
    const triggers: string[] = []
    const session = await started({ extensions: [keeper('byhand', { at: null }, (asked, ctx) => { triggers.push(asked.trigger); return summarise('手动')(asked, ctx) })] })
    await say(session, '一')
    await say(session, '二')
    expect(triggers).toEqual([])
    expect(await session.compactNow()).toMatchObject({ summary: '手动', by: 'ext:byhand' })
    expect(triggers).toEqual(['manual'])
    expect(await compactions(session)).toMatchObject([{ by: 'ext:byhand', reason: 'manual' }])
  })

  it('手动时它什么都不交:答「由它自己管理」并带名字;没有人负责:答 COMPACT_UNAVAILABLE;都不记账', async () => {
    const session = await started({ extensions: [keeper('outside', { at: null }, () => undefined)] })
    await say(session, '一')
    await expect(session.compactNow()).rejects.toMatchObject({ code: 'HISTORY_KEPT_BY_EXTENSION', details: { by: 'outside', name: '名字-outside' } })
    await world.host.deactivate('outside')
    await expect(session.compactNow()).rejects.toMatchObject({ code: 'COMPACT_UNAVAILABLE' })
    expect(await compactions(session)).toEqual([])
  })

  it('出错:这一轮停下、写明是哪只扩展、主模型零请求,不换别人来压', async () => {
    let others = 0
    const session = await started({ extensions: [keeper('spare', { at: 0 }, () => { others += 1 }), keeper('broken', { at: 0 }, () => { throw new Error('服务断了') })] })
    expect((await say(session, '一'))?.outcome).toBe('failed')
    expect(await errorOf(session)).toMatch(/broken.*compact.*服务断了/)
    expect(world.fake.requests).toHaveLength(0)
    expect(others).toBe(0)
  })

  it('手动压出错只影响那一次:会话照旧能聊,失败多少次都不会停掉那只扩展', async () => {
    const session = await started({ extensions: [keeper('broken', { at: null }, () => { throw new Error('服务断了') })] })
    await say(session, '一')
    for (let i = 0; i < 5; i++) await expect(session.compactNow()).rejects.toMatchObject({ code: 'COMPACT_FAILED', message: '服务断了' })
    expect((await say(session, '二'))?.outcome).toBe('completed')
  })

  it('用户中止:信号传到扩展,这一轮 aborted,什么都不记,也不算那只扩展失败', async () => {
    const entered = { count: 0 }
    const session = await started({ extensions: [keeper('slow', { at: 0 }, (_asked, ctx) => {
      entered.count += 1
      return new Promise((_resolve, reject) => { ctx.signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
    })] })
    for (let round = 1; round <= 4; round++) {
      await session.send({ text: `第${round}次` })
      while (entered.count < round) await new Promise((resolve) => setTimeout(resolve, 2))
      session.abort('user')
      expect((await session.idle())?.outcome).toBe('aborted')
    }
    expect(await compactions(session)).toEqual([])
    expect(world.fake.requests).toHaveLength(0)
  })

  it('先压再走 view:view 看到的是压缩之后的历史', async () => {
    const views: View[] = []
    const session = await started({ extensions: [keeper('both', { at: 0 }, summarise('短'), (api) => { api.stages.observe('view', (view) => { views.push(view) }) })] })
    await say(session, '一')
    await say(session, '二')
    await world.host.settled()
    expect(views.at(-1)?.messages.filter((m) => m.role !== 'system').map((m) => (m.content[0]?.kind === 'text' ? m.content[0].text : ''))).toEqual(['短', '二'])
  })

  it('登记错了当场说清:compact 不能 observe / transform,别的时机不能 answer', async () => {
    const wrong = async (activate: (api: ExtensionApi) => void) => buildWorld({ extensions: [defineExtension({ manifest: { id: 'wrong', name: 'w', version: '0', description: '' }, activate })] })
    world = await buildWorld({})
    await expect(wrong((api) => { api.stages.observe('compact', () => undefined) })).rejects.toThrow(/只能 answer/)
    await expect(wrong((api) => { (api.stages.transform as (stage: string, fn: unknown) => void)('compact', () => undefined) })).rejects.toThrow(/compact/)
    await expect(wrong((api) => { (api.stages.answer as (stage: string, options: object, fn: unknown) => void)('view', {}, () => undefined) })).rejects.toThrow(/不能 answer/)
  })
})
