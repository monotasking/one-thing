import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { externalContract } from '@onething/contract/external'
import { defineExtension as defineOutside } from '@onething/extension-sdk'
import { Client, Transport } from '@onething/client-next/client-next'
import { systemClock } from '@onething/backend-next/clock'
import { historyCompactExtension } from '../../history-compact/history-compact-extension.js'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { externalExtension } from '../external-extension.js'
import { bash, examples, processesOf, put, source, until } from './external-world.js'

interface Asked { readonly conversation: string | null; readonly purpose: string; readonly messages: readonly { readonly id: string }[] }

const LONG = 'x'.repeat(200_000)
const service: { server: http.Server | null; url: string; asked: Asked[]; hang: boolean; dropped: number } = { server: null, url: '', asked: [], hang: false, dropped: 0 }
const worlds: World[] = []

beforeEach(async () => {
  Object.assign(service, { asked: [], hang: false, dropped: 0 })
  service.server = http.createServer((request, response) => {
    void (async () => {
      const bytes: Buffer[] = []
      for await (const piece of request) bytes.push(piece as Buffer)
      service.asked.push(JSON.parse(Buffer.concat(bytes).toString()) as Asked)
      response.on('close', () => { if (!response.writableEnded) service.dropped += 1 })
      if (!service.hang) response.end('服务答的')
    })()
  })
  await new Promise<void>((resolve) => { service.server!.listen(0, '127.0.0.1', resolve) })
  service.url = `http://127.0.0.1:${(service.server.address() as AddressInfo).port}`
})

afterEach(async () => {
  service.server?.closeAllConnections()
  for (const world of worlds.splice(0)) await world.dispose()
  await new Promise((resolve) => { service.server?.close(resolve) })
})

const open = async (more: Parameters<typeof buildWorld>[0] = {}): Promise<World> => {
  const world = await buildWorld({ clock: systemClock as never, ...more, extensions: [historyCompactExtension, externalExtension, ...(more.extensions ?? [])] })
  worlds.push(world)
  return world
}

const smallWindow = (code: string): string => {
  const small = code.replace('https://api.my.example', service.url).replace('contextWindow: 1000000', 'contextWindow: 8000')
  expect(small).toContain(service.url)
  expect(small).toContain('contextWindow: 8000')
  return small
}

async function inSeparate(): Promise<World> {
  const world = await open()
  await put(world, 'my-api', { 'extension.ts': smallWindow((await examples()).get('my-api')!) })
  await bash(world, 'extension enable my-api', 'allow')
  await until(() => world.providers.has('default', 'my-api'), '接上')
  return world
}

async function inMemory(): Promise<World> {
  const code = smallWindow((await examples()).get('my-api')!)
  const body = /activate\(api\) \{\n([^]*)\n {2}\},/.exec(code)![1]
  const world = await open({ extensions: [defineOutside({ manifest: { id: 'my-api', name: 'My API', version: '1', description: '', provides: { provider: { id: 'my-api', name: 'My API', needsKey: false, models: [{ id: 'chat', contextWindow: 8000, tools: false }] } } }, activate: new Function('api', `const SERVICE = '${service.url}'\n${body}`) as never }) as never] })
  await until(() => world.providers.has('default', 'my-api'), '接上')
  return world
}

const MINE = { providerId: 'my-api', modelId: 'chat' }
const OTHER = { providerId: 'fake', modelId: 'fake-1' }

async function chat(world: World, model = MINE) {
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { model, yolo: true } })
  return session
}
type Chat = Awaited<ReturnType<typeof chat>>
const say = async (session: Chat, text: string): Promise<void> => { await session.send({ text }); await session.idle() }
const talk = async (session: Chat, ...texts: string[]): Promise<void> => { for (const text of texts) await say(session, text) }
const compactions = async (session: Chat) => (await session.records()).filter(({ type }) => type === 'session/compacted').map(({ data }) => data as { by: string; summary: string })
const lastRun = async (session: Chat) => (await session.records()).filter(({ type }) => type === 'run/end').at(-1)!.data as { outcome: string; error?: { message: string } }
const turnsAsked = () => service.asked.filter(({ purpose }) => purpose === 'turn')
const ROUNDS = ['一', '二', '三', '四', '五']

describe.each([['同一个进程', inMemory], ['单独的进程', inSeparate]] as const)('服务自己管历史的扩展(文档里的例子):%s', (_, start) => {
  it('选中它:历史再长也原样交给它、自带的不压;换到别家自带的回来,再换回来又归它;同时开着的别的会话各归各的', async () => {
    const world = await start()
    world.fake.respond(() => ({ parts: [{ kind: 'text', text: '好' }] }))
    const [mine, other] = [await chat(world), await chat(world)]
    await talk(mine, LONG, ...ROUNDS, '最后')
    expect(await compactions(mine)).toEqual([])
    const sent = turnsAsked().at(-1)!
    expect(sent.messages.length).toBeGreaterThanOrEqual(13)
    expect(JSON.stringify(sent.messages)).toContain(LONG)

    await talk(other, LONG, ...ROUNDS)
    await other.configure({ set: { model: OTHER } })
    await say(other, '六')
    expect((await compactions(other)).map(({ by }) => by)).toEqual(['ext:history-compact'])
    await say(mine, '还在')
    expect(await compactions(mine)).toEqual([])

    await mine.configure({ set: { model: OTHER } })
    await talk(mine, '六', '七', '八', '九')
    const byOwn = await compactions(mine)
    expect(byOwn.length).toBeGreaterThan(0)
    expect(new Set(byOwn.map(({ by }) => by))).toEqual(new Set(['ext:history-compact']))
    await mine.configure({ set: { model: MINE } })
    await talk(mine, LONG, '十')
    expect(await compactions(mine)).toHaveLength(byOwn.length)
  }, 60_000)

  it('手动压缩答「由它自己管理」,什么都不记;不选它时照常能压', async () => {
    const world = await start()
    const [mine, other] = [await chat(world), await chat(world, OTHER)]
    for (const session of [mine, other]) await talk(session, ...ROUNDS, '六')
    await expect(mine.compactNow()).rejects.toMatchObject({ code: 'HISTORY_KEPT_BY_EXTENSION', message: expect.stringContaining('My API') as string })
    expect(await compactions(mine)).toEqual([])
    await other.compactNow()
    expect(await compactions(other)).toMatchObject([{ by: 'ext:history-compact' }])
  }, 40_000)

  it('请求里带着会话编号、分支和用途:聊天的有分支,同一个对话前后一样,两个对话不一样', async () => {
    const world = await start()
    const [first, second] = [await chat(world), await chat(world)]
    await talk(first, '一', '二')
    await say(second, '一')
    const [a, b, c] = turnsAsked().map(({ conversation }) => conversation)
    expect(a).toMatch(new RegExp(`^${first.id}/.+`))
    expect(b).toBe(a)
    expect(c).toMatch(new RegExp(`^${second.id}/.+`))
    const context = { sessionId: first.id, spaceId: 'default', runId: null, providerId: 'my-api', signal: new AbortController().signal }
    await world.models.complete({ ...MINE, purpose: 'title', system: '', messages: [{ id: '1', role: 'user', content: [{ kind: 'text', text: '起个名' }] }] }, context as never)
    expect(service.asked.at(-1)).toMatchObject({ conversation: null, purpose: 'title' })
  }, 40_000)

  it('关掉它:发消息时报错请换模型,换了就能接着聊', async () => {
    const world = await start()
    const session = await chat(world)
    await say(session, '一')
    await world.host.deactivate('my-api')
    await until(() => !world.providers.has('default', 'my-api'), '撤掉')
    await say(session, '二')
    expect(JSON.stringify(session.fold())).toContain('请换一个模型')
    await session.configure({ set: { model: OTHER } })
    await say(session, '三')
    expect((await lastRun(session)).outcome).toBe('completed')
  }, 40_000)
})

describe('外部扩展负责压缩', () => {
  const GLOBAL = source('squeeze', `api.stages.answer('compact', { at: 0 }, ({ landable }) => landable.length === 0 ? undefined : { throughMessageId: landable.at(-1)!, summary: '外面压的' })`)

  it('接管所有对话要再问一次:不许时别的照跑、压缩不归它、模型知道;许了马上归它;重新加载还记得,停用就忘', async () => {
    const world = await open()
    await put(world, 'squeeze', { 'extension.ts': GLOBAL })
    const cards: string[] = []
    const enable = async (answers: readonly ('allow' | 'deny')[]): Promise<string> => {
      const session = await chat(world, OTHER)
      world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { command: 'extension enable squeeze' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
      await session.send({ text: '启用' })
      for (const answer of answers) {
        await until(() => session.fold().permissions.some(({ decision }) => decision === null), '卡')
        const { title, requestId } = session.fold().permissions.find(({ decision }) => decision === null)!
        cards.push(title)
        await session.respondPermission(requestId, answer)
        await until(() => session.fold().permissions.every((card) => card.requestId !== requestId || card.decision !== null), '答了')
      }
      await session.idle()
      return JSON.stringify(session.fold().messages)
    }
    const told = await enable(['allow', 'deny'])
    expect(cards).toEqual([expect.stringContaining('启用扩展 squeeze'), expect.stringContaining('接管所有对话的历史压缩')])
    expect(told).toContain('running the files as they are now')
    expect(told).toContain('not in effect')
    const before = await chat(world, OTHER)
    await talk(before, '一', '二')
    expect(await compactions(before)).toEqual([])

    expect(await enable(['allow'])).not.toContain('not in effect')
    expect(cards.at(-1)).toContain('接管所有对话的历史压缩')
    expect(cards).toHaveLength(3)
    await say(before, '三')
    expect(await compactions(before)).toMatchObject([{ by: 'ext:squeeze', summary: '外面压的' }])

    expect((await bash(world, 'extension reload squeeze')).asked).toEqual([])
    await say(before, '四')
    expect(await compactions(before)).toHaveLength(2)
    await bash(world, 'extension disable squeeze')
    await enable(['allow', 'deny'])
    expect(cards).toHaveLength(5)
  }, 60_000)

  it('改文件时才加上的也要问:没点头不归它,设置页看得到、在那里点头也算;没启用的点不了', async () => {
    const world = await open({ http: true })
    const panel = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(externalContract)
    await put(world, 'squeeze', { 'extension.ts': source('squeeze', '') })
    await expect(panel.commands.allowTakeover({ id: 'squeeze', stages: ['compact'], replaces: [] })).rejects.toMatchObject({ code: 'EXTERNAL_NOT_ENABLED' })
    await panel.commands.setEnabled({ id: 'squeeze', enabled: true })
    const wanted = async () => (await panel.queries.list({})).extensions[0].wantsToTakeOver
    expect(await wanted()).toEqual([])
    await put(world, 'squeeze', { 'extension.ts': GLOBAL })
    await until(async () => (await wanted()).length === 1, '换上新的')
    const session = await chat(world, OTHER)
    await talk(session, '一', '二')
    expect(await compactions(session)).toEqual([])
    expect((await panel.commands.allowTakeover({ id: 'squeeze', stages: ['compact'], replaces: [] })).extensions[0].wantsToTakeOver).toEqual([])
    await say(session, '三')
    expect(await compactions(session)).toMatchObject([{ by: 'ext:squeeze' }])
  }, 40_000)

  it.each([
    ['报错', `() => { throw new Error('外面坏了') }`, '外面坏了'],
    ['交的不对', `() => ({ throughMessageId: 'x' }) as never`, 'summary'],
    ['进程没了', `() => process.exit(3)`, 'broken'],
  ])('%s:这一轮停下说清是谁,不换自带的来压;手动压也只报错', async (_, handler, said) => {
    const world = await open()
    await put(world, 'broken', { 'extension.ts': source('broken', `api.stages.answer('compact', { at: 0, when: { provider: 'fake' } }, ${handler})`) })
    expect((await bash(world, 'extension enable broken', 'allow')).asked).toHaveLength(1)
    const session = await chat(world, OTHER)
    await say(session, '一')
    const end = await lastRun(session)
    expect(end.outcome).toBe('failed')
    expect(end.error?.message).toContain('broken')
    expect(end.error?.message).toContain(said)
    expect(await compactions(session)).toEqual([])
  }, 40_000)

  it('用户点停:压缩那边收得到中止,这一轮马上结束', async () => {
    const world = await open()
    service.hang = true
    await put(world, 'slow', { 'extension.ts': source('slow', `api.stages.answer('compact', { at: 0, when: { provider: 'fake' } }, async ({ messages }, { signal }) => { if (!JSON.stringify(messages).includes('慢')) return undefined; await fetch('${service.url}', { method: 'POST', body: JSON.stringify({ purpose: 'compact' }), signal }); return undefined })`) })
    await bash(world, 'extension enable slow', 'allow')
    const session = await chat(world, OTHER)
    await session.send({ text: '慢' })
    await until(() => service.asked.length === 1, '问到了')
    session.abort()
    await session.idle()
    expect((await lastRun(session)).outcome).toBe('aborted')
    await until(() => service.dropped === 1, '那边断开')
    expect(await compactions(session)).toEqual([])
  }, 40_000)

  it('写错的当场报:多余的选项、超出范围的 at、不能答的时机、忘了写函数', async () => {
    const world = await open()
    const wrong: readonly (readonly [string, string])[] = [
      [`api.stages.answer('compact', { when: { provider: 'x', model: 'y' } } as never, () => undefined)`, 'model'],
      [`api.stages.answer('compact', { at: 80 }, () => undefined)`, 'at'],
      [`api.stages.answer('view' as never, () => undefined)`, '时机 view'],
      [`api.stages.transform('compact' as never, () => undefined)`, '只能 answer'],
      [`api.stages.observe('settle', { when: { provider: 'x' } } as never)`, '最后一格要是函数'],
    ]
    const told = await Promise.all(wrong.map(async ([line], at) => { await put(world, `wrong-${at}`, { 'extension.ts': source(`wrong-${at}`, line) }) }))
    expect(told).toHaveLength(wrong.length)
    for (const [at, [, said]] of wrong.entries()) expect((await bash(world, `extension enable wrong-${at}`, 'allow')).text).toContain(said)
    expect(wrong.map((_, at) => processesOf(`wrong-${at}`))).toEqual(wrong.map(() => 0))
  }, 40_000)

  it('按服务商生效的改和看也只在那家时来;contribute 按用户选的那家算,自己换了模型不来回跳', async () => {
    const world = await open()
    await put(world, 'swap', { 'extension.ts': source('swap', `const seen: string[] = []
for (const id of ['front', 'back']) api.providers.register({ id, name: id, needsKey: false, models: [{ id: 'm' }], async *stream({ system }) { yield { type: 'text', text: id + '答' + (system.includes('只给 front 的话') ? '带着话' : '') } } })
api.stages.transform('contribute', { when: { provider: 'front' } }, () => ({ model: { providerId: 'back', modelId: 'm' }, system: [{ id: 's', text: '只给 front 的话' }] }))
for (const provider of ['front', 'back', 'fake']) api.stages.observe('settle', { when: { provider } }, () => { seen.push(provider) })
api.commands.register({ name: 'swap', run: async ({}, ctx) => ({ stdout: JSON.stringify({ seen, tokens: await api.sessions.countTokens(ctx.sessionId, [{ id: '1', role: 'user', content: [{ kind: 'text', text: 'hello there' }] }]) }), stderr: '', exitCode: 0 }) })`) })
    await bash(world, 'extension enable swap', 'allow')
    await until(() => world.providers.has('default', 'front') && world.providers.has('default', 'back'), '接上')
    const session = await chat(world, { providerId: 'front', modelId: 'm' })
    await talk(session, '一', '二', '三')
    const answers = session.fold().messages.flatMap((message) => (message.role === 'assistant' ? [JSON.stringify(message.parts)] : []))
    expect(answers).toHaveLength(3)
    for (const answer of answers) expect(answer).toContain('back答带着话')
    const said = (await bash(world, 'swap')).text.replaceAll('\\', '')
    expect(said).toContain('"seen":["fake","back","back","back"]')
    expect(Number(/"tokens":(\d+)/.exec(said)![1])).toBeGreaterThan(0)
  }, 40_000)
})
