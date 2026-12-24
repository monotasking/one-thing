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

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-hops-'))
  const workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const respond = (responder: FakeResponder): void => { (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider.respond(responder) }
const lastText = (request: Parameters<FakeResponder>[0]): string | null => {
  const last = request.messages.at(-1)
  if (last?.role !== 'user') return null
  return last.content.map((part) => (part.kind === 'text' ? part.text : '')).join('')
}
const toolCall = (name: string, args: unknown): ReturnType<FakeResponder> => ({ toolCalls: [{ id: `c${++calls}`, name, args }] })
const written = (session: Session): FoldedUserMessage[] => session.fold().messages.filter((message): message is FoldedUserMessage => message.role === 'user')
const runs = (session: Session): FoldedAssistantMessage[] => session.fold().messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant')
const threads = (): Promise<Session[]> => Promise.all(backend.sessions.list({ parent: project.id }).map((row) => backend.sessions.open(row.meta.id)))
const quiet = async (): Promise<void> => {
  for (let still = 0, seen = -1; still < 10;) {
    const all = [project, ...await threads()]
    const count = all.reduce((sum, session) => sum + session.fold().lastSeq, 0)
    still = count === seen && !all.some((session) => session.busy()) ? still + 1 : 0
    seen = count
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const slowly = (text: string): ReturnType<FakeResponder> => ({ parts: [{ kind: 'text', text, chunkSize: 1, paceMs: 20 }] })
const pingPong = (project: ReturnType<FakeResponder>, thread: ReturnType<FakeResponder>): FakeResponder => (request) => {
  const text = lastText(request)
  if (text === null) return project
  if (text.includes('开工')) return toolCall('thread_open', { title: '来回', instructions: '第一棒' })
  if (text.includes('做完了') || text.includes('继续')) return toolCall('write', { path: '#T1', content: '再来一棒' })
  return thread
}
const quickly = (text: string): ReturnType<FakeResponder> => ({ parts: [{ kind: 'text', text }] })

describe('会话互相叫醒的上限', () => {
  it('项目和线程来回叫醒:正好 10 轮之后停下,话留着、不起轮;用户说一句又能走 10 轮', async () => {
    respond(pingPong(quickly('好'), slowly('接到了,马上做')))
    await project.send({ text: '开工' })
    await quiet()
    const [thread] = await threads()
    const hops = [...written(project), ...written(thread)].flatMap((message) => message.hops ?? []).sort((a, b) => a - b)
    expect(hops).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(runs(project).length + runs(thread).length).toBe(1 + 10)

    const held = written(thread).at(-1)!
    expect(held).toMatchObject({ hops: 11, held: true, content: expect.stringContaining('先停在这里,等用户说话再接着做') })
    const results = runs(project).at(-1)!.parts.flatMap((part) => (part.kind === 'tool' ? [part.result] : []))
    expect(results).toEqual([expect.objectContaining({ text: expect.stringContaining('没有叫醒它:会话之间已经连续互相叫醒 10 轮') })])
    const row = (await backend.tasks.describe(thread.id)).row
    expect(row).toMatchObject({ state: 'waiting', waitingOn: { kind: 'person', label: '已连续互相叫醒 10 轮,等你说话' } })

    await project.send({ text: '继续' })
    await quiet()
    expect(runs(project).length + runs(thread).length).toBe(11 + 1 + 10)
    expect(written(thread).at(-1)!.held).toBe(true)
  })

  it('不断开新线程的也停:第 11 跳的线程建好了、有指令、没开始跑', async () => {
    respond((request) => {
      const text = lastText(request)
      if (text === null) return quickly('好')
      if (text.includes('第一棒')) return slowly('接到了,马上做')
      return toolCall('thread_open', { title: '接力', instructions: '第一棒' })
    })
    await project.send({ text: '开工' })
    await quiet()
    const all = await threads()
    expect(all).toHaveLength(6)
    expect(all.filter((thread) => runs(thread).length === 0).map((thread) => written(thread).map((message) => message.held))).toEqual([[true]])
  })

  it('汇报赶在项目还没说完时到,那一轮因此续下去:续一次也算一跳,照样停得住', async () => {
    respond(pingPong(slowly('好,我等它的汇报回来再说'), quickly('接到')))
    await project.send({ text: '开工' })
    await quiet()
    const [thread] = await threads()
    expect(runs(project)).toHaveLength(1)
    expect(written(project).map((message) => message.hops ?? 0)).toEqual([0, 2, 4, 6, 8, 10])
    expect(written(thread).at(-1)).toMatchObject({ hops: 11, held: true })
  })

  it('停住之后重启后端:不会自己接着跑,还是等用户', async () => {
    respond(pingPong(quickly('好'), slowly('接到了,马上做')))
    await project.send({ text: '开工' })
    await quiet()
    const [before] = await threads()
    const ran = runs(before).length
    await backend.dispose()
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
    project = await backend.sessions.open(project.id)
    await quiet()
    const after = await backend.sessions.open(before.id)
    expect(runs(after)).toHaveLength(ran)
    expect((await backend.tasks.describe(after.id)).row.state).toBe('waiting')
  })

  it('一次开 15 个线程,各自汇报:一个都不拦,叫醒按链算不按条数算', async () => {
    respond((request) => {
      const text = lastText(request)
      if (text === '开工') return { toolCalls: Array.from({ length: 15 }, (_, i) => ({ id: `many-${i}`, name: 'thread_open', args: { title: `活 ${i}`, instructions: '干活' } })) }
      return quickly('好')
    })
    await project.send({ text: '开工' })
    await quiet()
    const reports = written(project).filter((message) => message.hops !== undefined)
    expect(reports).toHaveLength(15)
    expect(reports.every((message) => message.hops! <= 2 && message.held === undefined)).toBe(true)
  })
})
