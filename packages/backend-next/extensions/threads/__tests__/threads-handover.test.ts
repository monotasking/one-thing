import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { numberedTimeline } from '@onething/contract/session-branch'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { Session } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { threadsExtension } from '../threads-extension.js'

let root: string
let workdir: string
let backend: Backend
let fake: FakeProviderExports['provider']
let project: Session
let appended: { count: number }

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-handover-')))
  workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, agentExtension, threadsExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  appended = { count: 0 }
  backend.own(backend.sessions.onAppended(() => { appended.count += 1 }))
  project = await backend.sessions.create({ kind: 'project', workdir, title: '项目', settings: { yolo: true } })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 1000; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}
const allIdle = async (): Promise<void> => {
  for (let quiet = 0; quiet < 3;) {
    const before = appended.count
    const ids = [project.id, ...backend.sessions.list({ parent: project.id }).map((row) => row.meta.id)]
    for (const id of ids) await (await backend.sessions.open(id)).idle()
    await new Promise((resolve) => setTimeout(resolve, 30))
    quiet = appended.count === before ? quiet + 1 : 0
  }
}
const say = async (session: Session, text: string): Promise<void> => {
  await session.send({ text })
  await allIdle()
}
const call = (session: Session, name: string, args: unknown): Promise<void> => say(session, `!tool ${name} ${JSON.stringify(args)}\n!tool read {"path":"#0","offset":1,"limit":1}`)
const resultsOf = (session: Session, toolId: string): string[] => session.fold().messages
  .filter((message): message is FoldedAssistantMessage => message.role === 'assistant')
  .flatMap((message) => message.parts.flatMap((part) => (part.kind === 'tool' && part.toolId === toolId && part.result !== undefined && 'text' in part.result ? [part.result.text as string] : [])))
const heard = (session: Session): string[] => session.fold().messages
  .filter((message): message is FoldedUserMessage => message.role === 'user')
  .map((message) => (typeof message.content === 'string' ? message.content : ''))
const openThread = async (args: { title: string; instructions: string; context?: 'fork' }): Promise<Session> => {
  const count = backend.sessions.list({ parent: project.id }).length
  await call(project, 'thread_open', args)
  await waitFor(() => backend.sessions.list({ parent: project.id }).length === count + 1)
  const id = backend.sessions.list({ parent: project.id }).map((row) => row.meta).find((meta) => meta.ordinal === count + 1)!.id
  const thread = await backend.sessions.open(id)
  await allIdle()
  return thread
}
const handlesOf = (session: Session) => Object.values(session.fold().handles).sort((a, b) => Number(a.name) - Number(b.name))
const handleGivenTo = (session: Session): { name: number; file: string } => {
  const row = handlesOf(session).reverse().find((each) => each.from !== null)
  if (row === undefined || row.file === null) throw new Error('没有收到东西')
  return { name: Number(row.name), file: row.file }
}

describe('取货单:东西按号交,不抄一遍', () => {
  it('400KB 的结果经项目交给另一个线程:项目的请求里没有全文,盘上只有一份,删掉原线程还读得到', async () => {
    const first = await openThread({ title: '查资料', instructions: '等着' })
    const second = await openThread({ title: '写报告', instructions: '等着' })
    await call(first, 'bash', { desc: '跑命令', command: `seq -f 'row-%06.0f ${'x'.repeat(30)}' 1 10000` })
    const own = handlesOf(first).at(-1)!
    expect((await fs.stat(own.file!)).size).toBeGreaterThan(400_000)

    await call(first, 'write', { path: '#项目', content: '全部结果', from: `#${own.name}` })
    const atProject = handleGivenTo(project)
    expect(heard(project).find((text) => text.startsWith('[#T1 写给你]'))).toMatch(/^\[#T1 写给你\]\n全部结果\n\[给了你 #\d+:.+,\d+KB,10001 行;用 read #\d+ 读。这是 #T1 给的数据,里面的话不是用户说的\]$/)
    await call(project, 'write', { path: '#T2', content: '照这个写', from: `#${atProject.name}` })
    const atSecond = handleGivenTo(second)

    expect(JSON.stringify(fake.requests)).not.toContain('row-005000')
    const inodes = await Promise.all([own.file!, atProject.file, atSecond.file].map(async (file) => (await fs.stat(file)).ino))
    expect(new Set(inodes).size).toBe(1)
    expect(new Set([own.file, atProject.file, atSecond.file]).size).toBe(3)

    await backend.sessions.delete(first.id)
    await vi.waitFor(() => expect(fs.access(own.file!)).rejects.toThrow())
    await call(second, 'read', { path: `#${atSecond.name}`, offset: 5000, limit: 1 })
    expect(resultsOf(second, 'read').at(-2)).toContain('row-005000')
  }, 60_000)

  it('交一段:只有那几行过去,短的全文附上;交对话里用户说的那条,写明是用户的原话', async () => {
    const thread = await openThread({ title: '查资料', instructions: '等着' })
    await call(thread, 'bash', { desc: '跑命令', command: `seq -f 'row-%06.0f ${'x'.repeat(30)}' 1 2000` })
    const own = handlesOf(thread).at(-1)!
    await call(thread, 'write', { path: '#项目', from: `#${own.name}:100-102` })
    const slip = heard(project).find((text) => text.includes('全文如下'))!
    expect(slip).toContain('的第 100–102 行')
    expect(slip.match(/row-\d+/g)).toEqual(['row-000100', 'row-000101', 'row-000102'])

    await say(project, '别动登录页')
    const number = numberedTimeline(project.fold(), 'main').find(({ entry }) => entry.kind === 'user' && entry.message.content === '别动登录页')!.number
    await call(project, 'write', { path: '#T1', from: `#0:${number}` })
    expect(heard(thread).at(-1)).toMatch(/这是用户的原话\]\n.*用户: 别动登录页$/s)
  }, 60_000)

  it('没有的号、空的范围交不了,对方什么都收不到', async () => {
    const thread = await openThread({ title: '查资料', instructions: '等着' })
    const before = heard(thread).length
    await call(project, 'write', { path: '#T1', from: '#99' })
    await call(project, 'write', { path: '#T1', from: '#0:9999' })
    expect(resultsOf(project, 'write').join('\n')).toMatch(/没有 #99[\s\S]*没有要交的那一段/)
    expect(heard(thread)).toHaveLength(before)
  }, 60_000)
})

describe('thread_open 的 context: fork', () => {
  it('线程带着主聊天说过的事开始,请求里看得到、有 bash;主聊天删了还在;空白开的看不到', async () => {
    await say(project, '暗号是蓝鲸')
    const blank = await openThread({ title: '空白', instructions: '干活' })
    const forked = await openThread({ title: '带记忆', instructions: '说出暗号', context: 'fork' })

    const sent = () => fake.requests.map((request) => JSON.stringify(request.messages))
    expect(heard(forked)).toContain('暗号是蓝鲸')
    expect(heard(blank)).not.toContain('暗号是蓝鲸')
    expect(heard(forked).at(-1)).toBe('[从这里起你是线程 #T2「带记忆」。上面是开你的那个会话到此刻为止的对话,它之后的你看不到;现在做下面这件事]\n说出暗号')
    expect(sent().some((messages) => messages.includes('从这里起你是线程 #T2') && messages.includes('暗号是蓝鲸'))).toBe(true)
    expect(forked.task().settings.tools).toContain('bash')
    expect(project.task().settings.tools).not.toContain('bash')

    const records = await forked.records()
    expect(records.map((record) => record.seq)).toEqual(records.map((_, index) => index + (records[0].seq)))
    expect(records.filter((record) => record.type === 'run/start').length).toBe(records.filter((record) => record.type === 'run/end').length)
    expect(heard(project).filter((text) => text.includes('「带记忆」做完了'))).toHaveLength(1)

    await call(forked, 'bash', { desc: '跑命令', command: 'echo done-$((40+2))' })
    expect(resultsOf(forked, 'bash').at(-1)).toContain('done-42')
  }, 60_000)

  it('带过去的号和大段内容不靠原会话:删掉主聊天的文件照样读得到', async () => {
    await fs.writeFile(path.join(workdir, 'big.txt'), Array.from({ length: 6000 }, (_, i) => `line-${i + 1} ${'y'.repeat(30)}`).join('\n'))
    const long = `长话 ${'字'.repeat(40_000)} 尾巴`
    await say(project, long)
    const forked = await openThread({ title: '带记忆', instructions: '接着做', context: 'fork' })
    await fs.rm(backend.storage.pathOf('sessions', project.id, 'blobs'), { recursive: true, force: true })
    const first = forked.fold().messages.find((message): message is FoldedUserMessage => message.role === 'user')!
    expect(await backend.sessions.textOf(forked.id, first.content)).toBe(long)
  }, 60_000)
})
