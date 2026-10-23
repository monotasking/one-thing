import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import { defineExtension } from '@onething/backend-next/extension'
import { buildWorld, type World } from './session-world.js'

const TOY_READINGS: Readonly<Record<string, readonly string[]>> = {
  文: ['wen'], 件: ['jian'], 管: ['guan'], 理: ['li'], 夹: ['jia'], 我: ['wo'], 们: ['men'], 的: ['de', 'di'], 旧: ['jiu'],
}

const toyReadingsExtension = defineExtension({
  manifest: { id: 'toy-readings', name: '玩具读法', version: '0.0.0', description: '测试用的读法包:几个汉字的拼音' },
  activate(api) {
    api.pick.registerReadingPack({ id: 'toy', readings: (char) => TOY_READINGS[char] ?? [] })
  },
})

let world: World
afterEach(async () => { await world.dispose() })

const overHttp = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)

async function titled(title: string | null, options: { pinned?: boolean; archived?: boolean; parentSessionId?: string; kind?: 'project' } = {}): Promise<string> {
  world.clock.advance(1000)
  const created = await world.sessions.create({
    ...(title === null ? {} : { title }),
    ...(options.parentSessionId === undefined ? {} : { parentSessionId: options.parentSessionId }),
    ...(options.kind === undefined ? {} : { kind: options.kind, workdir: world.workdir }),
  })
  if (options.pinned === true) await created.pin(true)
  if (options.archived === true) await created.archive(true)
  return created.id
}

const titlesOf = async (input: Parameters<ReturnType<typeof overHttp>['queries']['list']>[0]): Promise<Array<string | null>> => (await overHttp().queries.list(input)).items.map((card) => card.title)

describe('session.list 带 query:按标题挑', () => {
  it('只列标题挑得中的,没有标题的不列;卡片带 match:命中档与标题里命中的位置', async () => {
    world = await buildWorld({ http: true, extensions: [toyReadingsExtension] })
    await titled('文件管理')
    await titled('修网络')
    const untitled = await titled(null)
    const page = await overHttp().queries.list({ query: 'wjgl' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ title: '文件管理', match: { tier: 'initial', ranges: [{ start: 0, end: 4 }] } })
    expect((await overHttp().queries.list({ query: '网' })).items.map((card) => [card.title, card.match])).toEqual([['修网络', { tier: 'char', ranges: [{ start: 1, end: 2 }] }]])
    expect(await titlesOf({ query: 'zzz' })).toEqual([])
    expect(await titlesOf({ query: untitled })).toEqual([])
  })

  it('不给 query 或 query 只有空白:和原来一样列全部、卡片上没有 match', async () => {
    world = await buildWorld({ http: true, extensions: [toyReadingsExtension] })
    const first = await titled('文件')
    const second = await titled(null)
    for (const input of [{}, { query: '' }, { query: '  　' }]) {
      const page = await overHttp().queries.list(input)
      expect(page.items.map((card) => card.id)).toEqual([second, first])
      expect(page.items.every((card) => card.match === undefined)).toBe(true)
    }
  })

  it('先按命中档(原字 > 全拼 > 首字母),再按匹配分;同档同分才按不带 query 时的顺序(置顶的在前、最近更新的在前)', async () => {
    world = await buildWorld({ http: true, extensions: [toyReadingsExtension] })
    await titled('文件管理', { pinned: true })
    await titled('文件')
    await titled('我们的旧文件', { pinned: true })
    await titled('wj 笔记')
    await titled('文件夹')
    await titled('wenjian 草稿')
    expect(await titlesOf({ query: 'wj' })).toEqual(['wj 笔记', 'wenjian 草稿', '文件管理', '文件夹', '文件', '我们的旧文件'])
    expect((await overHttp().queries.list({ query: 'wj' })).items.map((card) => card.match?.tier)).toEqual(['char', 'char', 'initial', 'initial', 'initial', 'initial'])
    expect(await titlesOf({ query: 'wenjian' })).toEqual(['wenjian 草稿', '文件管理', '文件夹', '文件', '我们的旧文件'])
    expect((await overHttp().queries.list({ query: 'wenjian' })).items.map((card) => card.match?.tier)).toEqual(['char', 'reading', 'reading', 'reading', 'reading'])
  })

  it('别的筛选照旧先做:删了的、归档的、别的空间的不进挑选;游标分页按挑过的顺序翻', async () => {
    world = await buildWorld({ http: true, extensions: [toyReadingsExtension] })
    await world.spaces.create({ id: 'work', name: '工作' })
    const ids = []
    for (let index = 0; index < 5; index++) ids.push(await titled(`文件${index}`))
    await titled('文件归档', { archived: true })
    const deleted = await titled('文件删掉')
    await world.sessions.delete(deleted)
    world.clock.advance(1000)
    await world.sessions.create({ title: '文件别处', spaceId: 'work' })
    expect(await titlesOf({ query: 'wj', spaceId: 'default' })).toEqual(['文件4', '文件3', '文件2', '文件1', '文件0'])
    expect(await titlesOf({ query: 'wj', archived: true })).toEqual(['文件归档'])
    expect(await titlesOf({ query: 'wj', spaceId: 'work' })).toEqual(['文件别处'])
    const first = await overHttp().queries.list({ query: 'wj', spaceId: 'default', limit: 2 })
    const second = await overHttp().queries.list({ query: 'wj', spaceId: 'default', limit: 2, cursor: first.nextCursor! })
    const third = await overHttp().queries.list({ query: 'wj', spaceId: 'default', limit: 2, cursor: second.nextCursor! })
    expect([...first.items, ...second.items, ...third.items].map((card) => card.title)).toEqual(['文件4', '文件3', '文件2', '文件1', '文件0'])
    expect(third.nextCursor).toBeNull()
  })

  it('给 parent 列线程时也能挑,同分按序号', async () => {
    world = await buildWorld({ http: true, extensions: [toyReadingsExtension] })
    const project = await titled('项目', { kind: 'project' })
    await titled('改文件', { parentSessionId: project })
    await titled('修网络', { parentSessionId: project })
    await titled('删文件', { parentSessionId: project })
    expect(await titlesOf({ parent: project, query: 'wj' })).toEqual(['改文件', '删文件'])
  })
})
