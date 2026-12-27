import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { Session } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { threadsExtension } from '../threads-extension.js'

let root: string
let workdir: string
let backend: Backend
let parent: Session

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-report-'))
  workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  parent = await backend.sessions.create({ workdir, title: '父会话' })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 600; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}
const reports = (thread: Session): string[] => parent.fold().messages
  .filter((message): message is FoldedUserMessage => message.role === 'user' && message.source === `session:${thread.id}`)
  .map((message) => message.content as string)
const openThread = async (instructions: string): Promise<Session> => {
  await parent.send({ text: `!tool thread_open ${JSON.stringify({ title: '查资料', instructions })}` })
  await waitFor(() => backend.sessions.list({ parent: parent.id }).length === 1)
  return backend.sessions.open(backend.sessions.list({ parent: parent.id })[0].meta.id)
}
const settled = async (thread: Session, count: number): Promise<string[]> => {
  await waitFor(() => reports(thread).length === count)
  await parent.idle()
  return reports(thread)
}
const callFromParent = async (name: string, args: unknown): Promise<string> => {
  const line = `!tool ${name} ${JSON.stringify(args)}`
  await parent.send({ text: `${line}\n!tool read {"path":"#0","offset":1,"limit":1}` })
  await parent.idle()
  return toolTexts(parent).at(-2)!
}
const quiet = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 60))
  await parent.idle()
}
const toolTexts = (session: Session): string[] => session.fold().messages
  .filter((message): message is FoldedAssistantMessage => message.role === 'assistant')
  .flatMap((message) => message.parts.flatMap((part) => (part.kind === 'tool' && part.result !== undefined && 'text' in part.result ? [part.result.text as string] : [])))

describe('线程做完叫醒开它的会话', () => {
  it('没有 write 也没有 exit,最后的回复原文到父会话,来源是线程,父会话为它开一轮', async () => {
    const thread = await openThread('查一下')
    expect(await settled(thread, 1)).toEqual(['[#T1「查资料」做完了;下面是它最后的回复]\necho(1): 查一下'])
    const report = parent.fold().messages.find((message) => message.role === 'user' && message.source === `session:${thread.id}`)
    await waitFor(() => parent.fold().messages.some((message) => message.role === 'assistant' && message.status === 'completed' && message.readThrough.some((seq) => seq >= report!.seq)))
  })

  it('回复超过工具结果的上限:父会话拿到头尾与号,read 那个号读得到被省略的中间', async () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `第 ${i + 1} 行内容`)
    const thread = await openThread(lines.join('\n'))
    const [text] = await settled(thread, 1)
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(32 * 1024)
    expect(text).toContain('第 1 行内容')
    expect(text).toContain('第 4000 行内容')
    expect(text).not.toContain('第 1500 行内容')
    const [, name] = /完整输出是 #(\d+)/.exec(text)!
    expect(await callFromParent('read', { path: `#${name}`, offset: 1490, limit: 20 })).toContain('第 1500 行内容')
  })

  it('回复大到账本只存引用(超过 64KB):照样交头尾', async () => {
    const thread = await openThread(Array.from({ length: 6000 }, (_, i) => `第 ${i + 1} 行内容`).join('\n'))
    const [text] = await settled(thread, 1)
    expect(text).toMatch(/^\[#T1「查资料」做完了;下面是它最后的回复\]/)
    expect(text).toContain('第 6000 行内容')
  })

  it('exit 过的写明结果;exit 之后写的回复是交过去的那条', async () => {
    const thread = await openThread('!tool exit {"ok":true,"summary":"查到了\\n第二行"}')
    const [text] = await settled(thread, 1)
    expect(text).toMatch(/^\[#T1「查资料」办成了:查到了;下面是它最后的回复\]\n/)
    expect(thread.fold().meta.exit?.ok).toBe(true)
  })

  it('用户自己在线程里说话:只回他,父会话收不到;父会话再写给线程,做完又叫醒一次', async () => {
    const thread = await openThread('查一下')
    await settled(thread, 1)
    await thread.send({ text: '你查到哪了' })
    await thread.idle()
    await quiet()
    expect(reports(thread)).toHaveLength(1)
    await callFromParent('write', { path: '#T1', content: '再查一处' })
    expect((await settled(thread, 2))[1]).toContain('再查一处')
  })

  it('用户停掉线程:不叫醒父会话', async () => {
    const thread = await openThread('!hang')
    await waitFor(() => thread.busy())
    thread.abort('user')
    await thread.idle()
    await quiet()
    expect(reports(thread)).toEqual([])
  })

  it('线程出错:叫醒父会话并写明错在哪', async () => {
    const { provider } = backend.host.exportsOf('fake-provider') as FakeProviderExports
    provider.respond((request) => (JSON.stringify(request.messages.at(-1)).includes('会出错的活') && !JSON.stringify(request.messages).includes('thread_open') ? { fail: { name: 'ProviderError', message: '额度用完了' } } : undefined))
    const thread = await openThread('会出错的活')
    expect((await settled(thread, 1))[0]).toBe('[#T1「查资料」出错停下了:额度用完了;它没有写回复]')
  })
})

describe('重新生成之后', () => {
  const lastAnswer = (session: Session): FoldedAssistantMessage => session.fold().messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant').at(-1)!

  it('父会话重新生成出来的那一条里开线程:回话进那一条,父会话在那一条上接着跑', async () => {
    await parent.send({ text: '先说一句' })
    await parent.idle()
    const asked = parent.fold().messages[0]
    const { branchId } = await parent.retry(asked.id)
    await parent.idle()
    const thread = await openThread('查一下')
    await settled(thread, 1)
    const report = parent.fold().messages.find((message) => message.role === 'user' && message.source === `session:${thread.id}`)
    expect(report?.branchId).toBe(branchId)
    expect(lastAnswer(parent).branchId).toBe(branchId)
  })

  it('线程里重新生成那一轮,新的结果照样交给父会话', async () => {
    const thread = await openThread('查一下')
    await settled(thread, 1)
    await thread.retry(thread.fold().messages[0].id)
    await thread.idle()
    expect(await settled(thread, 2)).toHaveLength(2)
  })
})
