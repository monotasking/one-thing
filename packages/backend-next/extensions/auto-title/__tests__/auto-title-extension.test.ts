import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { autoTitleExtension, cleanTitle } from '../auto-title-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [autoTitleExtension] }) })
afterEach(async () => { await world.dispose() })

describe('自动标题扩展', () => {
  it('第一轮结束后请辅助模型起标题并改名(by ext:auto-title);第二轮不再起;建会话时给了标题的不碰', async () => {
    world.fake.script([
      { parts: [{ kind: 'text', text: 'Hono 是个小而快的 Web 框架。' }] },
      { parts: [{ kind: 'text', text: '「Hono 框架简介」。\n(还有一行多余的话)' }] },
      { parts: [{ kind: 'text', text: '第二轮回答' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: 'Hono 是什么' })
    await session.idle()
    await world.host.settled()
    expect(session.fold().meta.title).toBe('Hono 框架简介')
    const renamed = (await session.records()).filter((r) => r.type === 'session/renamed')
    expect(renamed.map((r) => r.data)).toEqual([{ title: 'Hono 框架简介', by: 'ext:auto-title' }])
    const titleRequest = world.fake.requests[1]
    expect(titleRequest?.system).toMatch(/24 个字/)
    expect(titleRequest?.messages.map((m) => m.content[0]).map((p) => (p?.kind === 'text' ? p.text : ''))).toEqual(['用户:Hono 是什么\n助手:Hono 是个小而快的 Web 框架。'])

    await session.send({ text: '再说一句' })
    await session.idle()
    await world.host.settled()
    expect(world.fake.requests).toHaveLength(3)
    expect((await session.records()).filter((r) => r.type === 'session/renamed')).toHaveLength(1)

    const titled = await world.sessions.create({ workdir: world.workdir, title: '我自己起的' })
    await titled.send({ text: '你好' })
    await titled.idle()
    await world.host.settled()
    expect(world.fake.requests).toHaveLength(4)
    expect(titled.fold().meta.title).toBe('我自己起的')
  })

  it('只数这一轮所在分支上的轮:第一轮失败后从第一句开分支重问,分支上那一轮是这条分支的第一轮,照常起标题;根分支上失败的那一轮不挡它', async () => {
    world.fake.script([{ fail: { name: 'ProviderHttpError', message: '503 忙' } }])
    const session = await world.sessions.create({ workdir: world.workdir })
    const { messageId: first } = await session.send({ text: 'Hono 是什么' })
    expect((await session.idle())?.outcome).toBe('failed')
    await world.host.settled()
    expect(session.fold().meta.title).toBeNull()
    const { branchId } = await session.branch({ fromMessageId: first })
    world.fake.script([
      { parts: [{ kind: 'text', text: 'Hono 是个小而快的 Web 框架。' }] },
      { parts: [{ kind: 'text', text: 'Hono 框架简介' }] },
    ])
    await session.send({ text: '换个问法:Hono 能做什么', branchId })
    expect((await session.idle())?.outcome).toBe('completed')
    await world.host.settled()
    expect(session.fold().meta.title).toBe('Hono 框架简介')
    const titleRequest = world.fake.requests.find((request) => request.system.includes('你给一段对话起标题'))
    expect(titleRequest?.messages[0]?.content[0]).toEqual({ kind: 'text', text: '用户:Hono 是什么\n助手:Hono 是个小而快的 Web 框架。' })
  })

  it('设置关掉就不起标题;cleanTitle 去引号、取首行、按字数截断', async () => {
    await world.settings.patch('auto-title', { enabled: false })
    world.fake.script([{ parts: [{ kind: 'text', text: '回答' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '你好' })
    await session.idle()
    await world.host.settled()
    expect(world.fake.requests).toHaveLength(1)
    expect(session.fold().meta.title).toBeNull()

    expect(cleanTitle('  “一句话总结”。 ', 24)).toBe('一句话总结')
    expect(cleanTitle('第一行\n第二行', 24)).toBe('第一行')
    expect(cleanTitle('一二三四五六七八九十', 4)).toBe('一二三四')
    expect(cleanTitle('', 24)).toBe('')
  })
})
