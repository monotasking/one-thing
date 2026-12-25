import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { Session } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import type { FakeResponder } from '../../fake-provider/fake-provider-provider.js'
import { threadsExtension } from '../threads-extension.js'

let root: string
let backend: Backend
let project: Session
let calls = 0

const assemble = (): Promise<Backend> => assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-stop-'))
  const workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  backend = await assemble()
  project = await backend.sessions.create({ kind: 'project', workdir, title: '项目', settings: { yolo: true } })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const respond = (responder: FakeResponder): void => { (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider.respond(responder) }
const lastText = (request: Parameters<FakeResponder>[0]): string | null => {
  const last = request.messages.at(-1)
  return last?.role === 'user' ? last.content.map((part) => (part.kind === 'text' ? part.text : '')).join('') : null
}
const toolCall = (name: string, args: unknown): ReturnType<FakeResponder> => ({ toolCalls: [{ id: `c${++calls}`, name, args }] })
const say = (text: string): ReturnType<FakeResponder> => ({ parts: [{ kind: 'text', text }] })
const forever = (): ReturnType<FakeResponder> => ({ parts: [{ kind: 'text', text: '做'.repeat(5000), chunkSize: 1, paceMs: 20 }] })
const runs = (session: Session): FoldedAssistantMessage[] => session.fold().messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant')
const written = (session: Session): FoldedUserMessage[] => session.fold().messages.filter((message): message is FoldedUserMessage => message.role === 'user')
const lastToolText = (session: Session): string => {
  const part = runs(session).flatMap((run) => run.parts).filter((one) => one.kind === 'tool').at(-1)
  return part?.kind === 'tool' && part.result !== null && part.result !== undefined && 'text' in part.result ? String(part.result.text) : ''
}
const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 300) throw new Error('等不到')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const thread = (): Promise<Session> => backend.sessions.open(backend.sessions.list({ parent: project.id })[0].meta.id)
const runningThread = async (): Promise<Session> => {
  await project.send({ text: '开工' })
  await project.idle()
  const opened = await thread()
  await until(() => runs(opened).some((run) => run.status === 'streaming'))
  return opened
}
const plan = (answers: Readonly<Record<string, () => ReturnType<FakeResponder>>>): FakeResponder => (request) => {
  const text = lastText(request)
  if (text === null) return say('好')
  const key = Object.keys(answers).find((each) => text.includes(each))
  return key === undefined ? say('好') : answers[key]()
}
const OPEN = (): ReturnType<FakeResponder> => toolCall('thread_open', { title: '长活', instructions: '慢慢做' })
const STOP = (): ReturnType<FakeResponder> => toolCall('stop', { id: '#T1' })

describe('stop 停线程', () => {
  it('停掉它正在跑的一轮:记下是谁停的,不叫醒项目,不删会话,之后写给它又能接着做', async () => {
    respond(plan({ 开工: OPEN, 慢慢做: forever, 停掉它: STOP, 换个做法: () => toolCall('write', { path: '#T1', content: '改成新方向' }) }))
    const opened = await runningThread()
    await project.send({ text: '停掉它' })
    await project.idle()
    expect(lastToolText(project)).toBe('#T1 已停下。它的会话还在:要它接着做就 write #T1')
    expect(runs(opened)).toHaveLength(1)
    expect(runs(opened)[0].status).toBe('aborted')
    const end = (await opened.records()).filter((record) => record.type === 'run/end').at(-1)
    expect(end).toMatchObject({ data: { outcome: 'aborted', by: `session:${project.id}` } })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(written(project).map((message) => message.source)).toEqual(['user', 'user'])

    await project.send({ text: '换个做法' })
    await project.idle()
    await until(() => runs(opened).length === 2)
  })

  it('连同它转到后台的命令一起停,停掉的命令不再叫醒线程', async () => {
    respond(plan({ 开工: OPEN, 慢慢做: () => toolCall('bash', { desc: '跑命令', command: 'sleep 60', wait: 0 }), 停掉它: STOP }))
    await project.send({ text: '开工' })
    await project.idle()
    const opened = await thread()
    await until(() => !opened.busy() && backend.calls.running(opened.id) === 1)
    await project.idle()
    await project.send({ text: '停掉它' })
    await project.idle()
    expect(lastToolText(project)).toBe('#T1 这会儿没有在跑的一轮;它在后台跑的 1 条命令已停')
    expect(backend.calls.running(opened.id)).toBe(0)
    const ran = runs(opened).length
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(runs(opened)).toHaveLength(ran)
  })

  it('项目写进去还排着队的话一起停,不会让它又跑起来,重启后也不会', async () => {
    respond(plan({ 开工: OPEN, 慢慢做: forever, 再补一句: () => toolCall('write', { path: '#T1', content: '补充' }), 停掉它: STOP }))
    const opened = await runningThread()
    await project.send({ text: '再补一句' })
    await project.idle()
    await project.send({ text: '停掉它' })
    await project.idle()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(opened.busy()).toBe(false)
    expect(runs(opened).map((run) => [run.status, run.parts.length])).toEqual([['aborted', 1], ['aborted', 0]])

    await backend.dispose()
    backend = await assemble()
    respond(() => say('好'))
    project = await backend.sessions.open(project.id)
    const reopened = await backend.sessions.open(opened.id)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(runs(reopened)).toHaveLength(2)
  })

  it('用户自己在线程里插的话:停掉之后马上拿它开始新的一轮', async () => {
    respond(plan({ 开工: OPEN, 慢慢做: forever, 停掉它: STOP, 我自己来说: () => say('听到了') }))
    const opened = await runningThread()
    await opened.send({ text: '我自己来说' })
    await project.send({ text: '停掉它' })
    await project.idle()
    await until(() => !opened.busy())
    expect(runs(opened).map((run) => run.status)).toEqual(['aborted', 'completed'])
  })

  it('用户的话和项目写的话排在同一轮里:停的时候不吞掉用户的话;停过之后再写给它,照样做', async () => {
    respond(plan({ 开工: OPEN, 慢慢做: forever, 再补一句: () => toolCall('write', { path: '#T1', content: '补充' }), 停掉它: STOP, 我自己来说: () => ({ parts: [{ kind: 'text', text: '听到了'.repeat(20), chunkSize: 1, paceMs: 20 }] }), 重新来: () => toolCall('write', { path: '#T1', content: '新方向' }), 新方向: () => say('按新方向做完') }))
    const opened = await runningThread()
    await project.send({ text: '再补一句' })
    await project.idle()
    await opened.send({ text: '我自己来说' })
    await project.send({ text: '停掉它' })
    await project.idle()
    await project.send({ text: '重新来' })
    await project.idle()
    await until(() => !opened.busy())
    expect(runs(opened).map((run) => run.status)).toEqual(['aborted', 'completed'])
    const said = runs(opened)[1].parts.flatMap((part) => (part.kind === 'text' ? [part.content] : []))
    expect(said).toEqual(['听到了'.repeat(20), '按新方向做完'])
  })

  it('没在跑也没有命令:照实说;停不了父会话,也停不了不存在的名字', async () => {
    respond(plan({ 开工: OPEN, 慢慢做: () => say('做完'), 停掉它: STOP, 停个没有的: () => toolCall('stop', { id: '#T9' }), 停上面: () => toolCall('stop', { id: '#项目' }) }))
    await project.send({ text: '开工' })
    await project.idle()
    const opened = await thread()
    await until(() => !opened.busy() && !project.busy())
    await project.send({ text: '停掉它' })
    await project.idle()
    expect(lastToolText(project)).toBe('#T1 这会儿没有在跑,不用停')
    await project.send({ text: '停个没有的' })
    await project.idle()
    expect(lastToolText(project)).toContain('没有 #T9;能停的有:#T1')
    await opened.send({ text: '停上面' })
    await opened.idle()
    expect(lastToolText(opened)).toContain('#项目 不能停')
    expect(project.busy()).toBe(false)
  })
})
