import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatLocalTime } from '@onething/contract/session-turns'
import type { Session } from '../../../session/session.js'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { threadsExtension } from '../threads-extension.js'
import { HISTORY_READ_BUDGET_BYTES } from '../threads-history.js'

const SCENARIO_TIMEOUT_MS = 20_000
const HOUR_MS = 3_600_000
const READ_HINT = '要读某一轮的原文:history_read {"fromMessageId":"<消息 id>"},线程里的再加 "thread":"T<n>"。'

interface ToolOutcome {
  readonly ok: boolean
  readonly text: string
  readonly fullBytes?: number
  readonly messageId: string
}

interface Seeded {
  readonly project: Session
  readonly thread: Session
  readonly main: readonly string[]
  readonly threadIds: readonly string[]
}

describe('历史工具 history_search / history_read', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let world: World
  let calls: number
  beforeEach(async () => {
    world = await buildWorld({ extensions: [threadsExtension] })
    calls = 0
  })
  afterEach(async () => { await world.dispose() })

  const newProject = () => world.sessions.create({ kind: 'project', workdir: world.workdir, title: '项目' })
  const say = async (session: Session, text: string): Promise<string> => {
    const { messageId } = await session.send({ text })
    await session.idle()
    return messageId
  }
  const callTool = async (session: Session, name: string, args: Record<string, unknown>): Promise<ToolOutcome> => {
    calls += 1
    world.fake.script([{ toolCalls: [{ id: `call-${calls}`, name, args }] }, { parts: [{ kind: 'text', text: '看完了' }] }])
    const messageId = await say(session, `调 ${name}`)
    const result = (await session.records()).filter((record) => record.type === 'toolCall/result').at(-1)!.data as { ok: boolean; result: { text: string; fullBytes?: number } }
    return { ok: result.ok, text: result.result.text, ...(result.result.fullBytes === undefined ? {} : { fullBytes: result.result.fullBytes }), messageId }
  }
  const timeOf = (session: Session, messageId: string): string => formatLocalTime(session.fold().messages.find((message) => message.id === messageId)!.time)
  const hitHeads = (text: string): string[] => text.split('\n').filter((line) => /^\[\d\d-\d\d \d\d:\d\d\] /.test(line))

  async function seed(): Promise<Seeded> {
    const project = await newProject()
    world.clock.advance(60_000)
    const m1 = await say(project, '登录偶发超时,查一下')
    world.clock.advance(3 * HOUR_MS)
    const m2 = await say(project, '顺手把 utils 拆了')
    const m3 = await say(project, '数据库 连接池 也看看')
    const thread = await world.sessions.create({ parentSessionId: project.id, title: '修登录' })
    world.clock.advance(60_000)
    const t1 = await say(thread, '连接池超时改成 30 秒')
    const t2 = await say(thread, '再跑一遍登录测试')
    return { project, thread, main: [m1, m2, m3], threadIds: [t1, t2] }
  }

  it('history_search 搜到主聊天与线程里的命中:带时间、主聊天或短号、消息 id、命中行前后各一行;多词都要出现、大小写不敏感;自己的调用不进语料;没命中说清搜了几个会话几轮', async () => {
    const { project, thread, main: [m1, m2, m3], threadIds: [t1, t2] } = await seed()

    const login = await callTool(project, 'history_search', { query: '登录' })
    expect(login.ok).toBe(true)
    expect(login.text).toBe([
      '搜「登录」:2 个会话(主聊天、T1)共 5 轮,命中 2 轮(按时间先后):',
      '',
      `[${timeOf(project, m1)}] 主聊天 ${m1}: 用户: 登录偶发超时,查一下 → 助手: echo(1): 登录偶发超时,查一下`,
      '  > 用户: 登录偶发超时,查一下',
      '    助手: echo(1): 登录偶发超时,查一下',
      '',
      `[${timeOf(thread, t2)}] T1 ${t2}: 用户: 再跑一遍登录测试 → 助手: echo(2): 再跑一遍登录测试`,
      '  > 用户: 再跑一遍登录测试',
      '    助手: echo(2): 再跑一遍登录测试',
      '',
      READ_HINT,
    ].join('\n'))

    const again = await callTool(project, 'history_search', { query: '登录' })
    expect(again.text.split('\n')[0]).toBe('搜「登录」:2 个会话(主聊天、T1)共 6 轮,命中 2 轮(按时间先后):')

    const both = await callTool(project, 'history_search', { query: '连接池  超时' })
    expect(both.text.split('\n')[0]).toBe('搜「连接池  超时」:2 个会话(主聊天、T1)共 7 轮,命中 1 轮(按时间先后):')
    expect(hitHeads(both.text)).toEqual([`[${timeOf(thread, t1)}] T1 ${t1}: 用户: 连接池超时改成 30 秒 → 助手: echo(1): 连接池超时改成 30 秒`])

    const upper = await callTool(project, 'history_search', { query: 'UTILS' })
    expect(hitHeads(upper.text)).toEqual([`[${timeOf(project, m2)}] 主聊天 ${m2}: 用户: 顺手把 utils 拆了 → 助手: echo(2): 顺手把 utils 拆了`])

    const pool = await callTool(project, 'history_search', { query: '连接池' })
    expect(hitHeads(pool.text).map((line) => line.split(': ')[0])).toEqual([`[${timeOf(project, m3)}] 主聊天 ${m3}`, `[${timeOf(thread, t1)}] T1 ${t1}`])

    const none = await callTool(project, 'history_search', { query: 'kubernetes' })
    expect(none).toMatchObject({ ok: true, text: '没有命中「kubernetes」:搜了 2 个会话(主聊天、T1)共 10 轮。' })
  })

  it('history_search 最多列 20 条:多了只列最近 20 轮并说更早的有几轮没列', async () => {
    const project = await newProject()
    const ids: string[] = []
    for (let n = 1; n <= 23; n++) {
      world.clock.advance(60_000)
      ids.push(await say(project, `第 ${n} 次看日志`))
    }
    const result = await callTool(project, 'history_search', { query: '日志' })
    expect(result.text.split('\n')[0]).toBe('搜「日志」:1 个会话(主聊天)共 23 轮,命中 23 轮,下面是最近 20 轮(按时间先后);更早的 3 轮没列出,加词或用 since / thread 缩小范围:')
    const heads = hitHeads(result.text)
    expect(heads).toHaveLength(20)
    expect(heads[0]).toBe(`[${timeOf(project, ids[3])}] 主聊天 ${ids[3]}: 用户: 第 4 次看日志 → 助手: echo(4): 第 4 次看日志`)
    expect(heads[19]).toContain(ids[22])
  })

  it('history_search 的 since(相对写法与 ISO)过滤掉早的轮;thread 只搜那一个线程;不是本项目的线程报错;since 写错报参数错', async () => {
    const { project, thread, threadIds: [t1, t2] } = await seed()
    const cutoff = formatLocalTime(world.clock.now() - 2 * HOUR_MS)

    const relative = await callTool(project, 'history_search', { query: '登录', since: '2h' })
    expect(relative.text.split('\n')[0]).toBe(`搜「登录」:2 个会话(主聊天、T1)共 4 轮(只算 ${cutoff} 之后的),命中 1 轮(按时间先后):`)
    expect(hitHeads(relative.text)).toEqual([`[${timeOf(thread, t2)}] T1 ${t2}: 用户: 再跑一遍登录测试 → 助手: echo(2): 再跑一遍登录测试`])

    const iso = await callTool(project, 'history_search', { query: '登录', since: new Date(world.clock.now() - 2 * HOUR_MS).toISOString() })
    expect(iso.text.split('\n')[0]).toBe(`搜「登录」:2 个会话(主聊天、T1)共 5 轮(只算 ${cutoff} 之后的),命中 1 轮(按时间先后):`)
    expect(hitHeads(iso.text)).toEqual(hitHeads(relative.text))

    const onlyThread = await callTool(project, 'history_search', { query: '连接池', thread: 'T1' })
    expect(onlyThread.text.split('\n')[0]).toBe('搜「连接池」:1 个会话(T1)共 2 轮,命中 1 轮(按时间先后):')
    expect(hitHeads(onlyThread.text)).toEqual([`[${timeOf(thread, t1)}] T1 ${t1}: 用户: 连接池超时改成 30 秒 → 助手: echo(1): 连接池超时改成 30 秒`])

    const other = await world.sessions.create({ kind: 'project', workdir: world.workdir, title: '别的项目' })
    const stranger = await world.sessions.create({ parentSessionId: other.id, title: '别人的' })
    const foreign = await callTool(project, 'history_search', { query: '登录', thread: stranger.id })
    expect(foreign).toMatchObject({ ok: false, text: `工具执行失败:本项目没有线程 ${stranger.id};现有的线程:T1` })

    const badSince = await callTool(project, 'history_search', { query: '登录', since: '昨天' })
    expect(badSince.ok).toBe(false)
    expect(badSince.text).toContain('since 要是 ISO 时间(2026-10-17T09:00)或 30m / 2h / 3d 这样的相对写法,收到的是 昨天')
  })

  it('history_read 缺省读主聊天最近 5 轮(用户的话、助手文字、工具调用一行与结果、附件名);fromMessageId 从中间读并说从哪接着读;thread 读线程;找不到的消息报错', async () => {
    const project = await newProject()
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'A')
    await fs.writeFile(path.join(world.workdir, 'notes.md'), '# 笔记')
    const ids: string[] = []
    for (let n = 1; n <= 7; n++) {
      world.clock.advance(60_000)
      if (n !== 4) {
        ids.push(await say(project, `第${n}句`))
        continue
      }
      world.fake.script([{ toolCalls: [{ id: 'read-4', name: 'read', args: { path: 'a.txt' } }] }, { parts: [{ kind: 'text', text: '读完了\n第二行' }] }])
      const { messageId } = await project.send({ text: '第4句\n看看 a.txt', attachments: [{ path: path.join(world.workdir, 'notes.md') }] })
      await project.idle()
      ids.push(messageId)
    }
    const readResult = (project.fold().messages.find((message) => message.role === 'assistant' && message.userMessageId === ids[3])!)
    const readPart = readResult.role === 'assistant' ? readResult.parts.find((part) => part.kind === 'tool') : undefined
    const readText = readPart?.kind === 'tool' && readPart.result !== undefined && 'text' in readPart.result && typeof readPart.result.text === 'string' ? readPart.result.text : ''
    const block = (n: number): string => `[${timeOf(project, ids[n - 1])}] ${ids[n - 1]}\n用户: 第${n}句\n助手: echo(${n}): 第${n}句`

    const recent = await callTool(project, 'history_read', {})
    expect(recent.ok).toBe(true)
    expect(recent.text).toBe([
      `主聊天(会话 ${project.id})共 7 轮,这里是第 3–7 轮:`,
      '',
      [
        block(3),
        [`[${timeOf(project, ids[3])}] ${ids[3]}`, '用户: 第4句', '看看 a.txt', '[附件 notes.md]', '[调用 read {"path":"a.txt"}]', `[结果] ${readText.replace(/\s+/g, ' ').trim()}`, '助手: 读完了', '第二行'].join('\n'),
        block(5),
        block(6),
        block(7),
      ].join('\n\n'),
    ].join('\n'))

    const middle = await callTool(project, 'history_read', { fromMessageId: ids[1], lastTurns: 2 })
    expect(middle.text).toBe([
      `主聊天(会话 ${project.id})共 8 轮,这里是第 2–3 轮:`,
      '',
      [block(2), block(3)].join('\n\n'),
      '',
      `[后面还有 5 轮;从消息 ${ids[3]} 起用 history_read 继续:history_read {"fromMessageId":"${ids[3]}"}]`,
    ].join('\n'))

    const self = await callTool(project, 'history_read', { fromMessageId: recent.messageId, lastTurns: 1 })
    expect(self.text).toContain(`用户: 调 history_read\n[调用 history_read {}]\n[结果] 主聊天(会话 ${project.id})共 7 轮,这里是第 3–7 轮:`)

    const missing = await callTool(project, 'history_read', { fromMessageId: 'nope' })
    expect(missing).toMatchObject({ ok: false })
    expect(missing.text).toContain('主聊天 里没有消息 nope(正在跑的这一轮不算)')

    const thread = await world.sessions.create({ parentSessionId: project.id, title: '修登录' })
    const t1 = await say(thread, '连接池超时改成 30 秒')
    const t2 = await say(thread, '再跑一遍登录测试')
    const threadRead = await callTool(project, 'history_read', { thread: 'T1' })
    expect(threadRead.text).toBe([
      `T1 修登录(会话 ${thread.id})共 2 轮,这里是第 1–2 轮:`,
      '',
      `[${timeOf(thread, t1)}] ${t1}\n用户: 连接池超时改成 30 秒\n助手: echo(1): 连接池超时改成 30 秒`,
      '',
      `[${timeOf(thread, t2)}] ${t2}\n用户: 再跑一遍登录测试\n助手: echo(2): 再跑一遍登录测试`,
    ].join('\n'))
  })

  it('history_read 超长按轮截到约 24KB、末尾说从哪条消息接着读;单独一轮就超长时截这一轮并说明;都不碰 runner 的 32KB 封顶', async () => {
    const project = await newProject()
    const ids: string[] = []
    for (let n = 1; n <= 6; n++) ids.push(await say(project, `${n}${'x'.repeat(5_000)}`))
    const giant = await say(project, 'y'.repeat(30_000))

    const recent = await callTool(project, 'history_read', { lastTurns: 5 })
    expect(recent.fullBytes).toBeUndefined()
    expect(Buffer.byteLength(recent.text, 'utf8')).toBeLessThanOrEqual(HISTORY_READ_BUDGET_BYTES + 512)
    expect(recent.text.split('\n')[0]).toBe(`主聊天(会话 ${project.id})共 7 轮,这里是第 3–4 轮:`)
    expect(recent.text).toContain(`用户: 3${'x'.repeat(5_000)}`)
    expect(recent.text).toContain(`用户: 4${'x'.repeat(5_000)}`)
    expect(recent.text).not.toContain(`用户: 5${'x'}`)
    expect(recent.text.split('\n').at(-1)).toBe(`[到这里约 24KB,后面的没给;从消息 ${ids[4]} 起用 history_read 继续:history_read {"fromMessageId":"${ids[4]}"}]`)

    const single = await callTool(project, 'history_read', { fromMessageId: giant, lastTurns: 1 })
    expect(single.fullBytes).toBeUndefined()
    expect(Buffer.byteLength(single.text, 'utf8')).toBeLessThanOrEqual(HISTORY_READ_BUDGET_BYTES + 512)
    expect(single.text.split('\n')[0]).toBe(`主聊天(会话 ${project.id})共 8 轮,这里是第 7 轮:`)
    expect(single.text).toMatch(/\n\[这一轮共 \d+ 字节,太长,只给了前 24KB\]\n/)
    expect(single.text.split('\n').at(-1)).toBe(`[到这里约 24KB,后面的没给;从消息 ${recent.messageId} 起用 history_read 继续:history_read {"fromMessageId":"${recent.messageId}"}]`)
  })

  it('在线程里调两只工具都报错:只能在 project 会话里用;轮照常收场', async () => {
    const project = await newProject()
    const thread = await world.sessions.create({ parentSessionId: project.id, title: '线程' })
    const search = await callTool(thread, 'history_search', { query: '登录' })
    const read = await callTool(thread, 'history_read', {})
    expect([search, read].map((outcome) => [outcome.ok, outcome.text])).toEqual([
      [false, '工具执行失败:history_search 只能在 project 会话里用,这个会话是 coding 会话'],
      [false, '工具执行失败:history_read 只能在 project 会话里用,这个会话是 coding 会话'],
    ])
    expect((await thread.records()).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })
  })

  it('只看根分支:主聊天与线程各开一条分支、在分支里聊两句,history_read / thread_read 读不到、history_search 搜不到分支里的话;根分支上的照旧在', async () => {
    const project = await newProject()
    const mainFork = await say(project, '主线 苹果')
    const mainBranch = (await project.branch({ fromMessageId: mainFork })).branchId
    for (const text of ['分支 香蕉', '分支 樱桃']) {
      await project.send({ text, branchId: mainBranch })
      await project.idle()
    }
    const thread = await world.sessions.create({ parentSessionId: project.id, title: '支线' })
    const threadFork = await say(thread, '线程主线 葡萄')
    const threadBranch = (await thread.branch({ fromMessageId: threadFork })).branchId
    for (const text of ['线程分支 西瓜', '线程分支 柚子']) {
      await thread.send({ text, branchId: threadBranch })
      await thread.idle()
    }
    const readMain = await callTool(project, 'history_read', { lastTurns: 20 })
    const readThread = await callTool(project, 'history_read', { thread: 'T1', lastTurns: 20 })
    const threadRead = await callTool(project, 'thread_read', { thread: 'T1', lastTurns: 20 })
    expect([readMain.ok, readThread.ok, threadRead.ok]).toEqual([true, true, true])
    expect(readMain.text).toContain('主线 苹果')
    for (const word of ['香蕉', '樱桃']) expect(readMain.text).not.toContain(word)
    for (const text of [readThread.text, threadRead.text]) {
      expect(text).toContain('线程主线 葡萄')
      for (const word of ['西瓜', '柚子']) expect(text).not.toContain(word)
    }
    expect((await callTool(project, 'history_search', { query: '苹果' })).text).toContain('主线 苹果')
    expect((await callTool(project, 'history_search', { query: '葡萄' })).text).toContain('线程主线 葡萄')
    for (const word of ['香蕉', '柚子']) expect((await callTool(project, 'history_search', { query: word })).text).toMatch(/^没有命中/)
  })
})
