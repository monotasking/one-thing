import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatLocalTime } from '@onething/contract/session-turns'
import type { Session } from '../../../session/session.js'
import { buildWorld, turnWithSteering, type World } from '../../../session/__tests__/session-world.js'
import { threadsExtension } from '../threads-extension.js'
import { HISTORY_READ_BUDGET_BYTES } from '../threads-history.js'

const SCENARIO_TIMEOUT_MS = 20_000

interface ToolOutcome {
  readonly ok: boolean
  readonly text: string
  readonly fullBytes?: number
  readonly messageId: string
}

describe('历史工具 history_read', { timeout: SCENARIO_TIMEOUT_MS }, () => {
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

  it('插话归它插进的那一轮(按分支时间线分轮):一轮一块,块里按时间线排 —— 起头的话、第一步、插的话、第二步;共几轮按这个数', async () => {
    const project = await newProject()
    const turn = await turnWithSteering(world, project)
    const read = await callTool(project, 'history_read', {})
    const [header, blank, ...block] = read.text.split('\n')
    expect([header, blank]).toEqual([`主聊天(会话 ${project.id})共 1 轮,这里是第 1 轮:`, ''])
    expect(block[0]).toBe(`[${timeOf(project, turn.openerId)}] ${turn.openerId}`)
    expect(block.slice(1).map((line) => (line.startsWith('[出错]') ? '[出错]' : line))).toEqual(['用户: 开始', '助手: 先做第一步', '[调用 read {"path":"missing.txt"}]', '[出错]', '用户: 补充一句', '助手: 收到补充'])
    expect(read.text).not.toContain(turn.steerId)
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

  it('在线程里调 history_read 报错:只能在 project 会话里用;轮照常收场', async () => {
    const project = await newProject()
    const thread = await world.sessions.create({ parentSessionId: project.id, title: '线程' })
    const read = await callTool(thread, 'history_read', {})
    expect([read.ok, read.text]).toEqual([false, '工具执行失败:history_read 只能在 project 会话里用,这个会话是 coding 会话'])
    expect((await thread.records()).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })
  })

  it('只看根分支:主聊天与线程各开一条分支、在分支里聊两句,history_read / thread_read 读不到分支里的话;根分支上的照旧在', async () => {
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
  })
})
