import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { Session } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { threadsExtension } from '../threads-extension.js'
import { pickModel } from '../threads-model.js'

let root: string
let backend: Backend
let project: Session

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-model-'))
  const workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const open = async (args: Readonly<Record<string, unknown>>): Promise<string> => {
  (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider.respond((request) => {
    const last = request.messages.at(-1)
    const text = last?.role === 'user' ? last.content.map((part) => (part.kind === 'text' ? part.text : '')).join('') : ''
    return text.includes('开工') ? { toolCalls: [{ id: 'open', name: 'thread_open', args: { title: '查资料', instructions: '查一下', ...args } }] } : { parts: [{ kind: 'text', text: '好' }] }
  })
  await project.send({ text: '开工' })
  await project.idle()
  const parts = project.fold().messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant').flatMap((message) => message.parts)
  const result = parts.flatMap((part) => (part.kind === 'tool' && part.toolId === 'thread_open' ? [part.result] : [])).at(-1)
  return result !== null && result !== undefined && 'text' in result ? String(result.text) : ''
}
const threads = () => backend.sessions.list({ parent: project.id })

describe('开线程时挑模型', () => {
  it('写大概的名字,对得上唯一一个就用它,结果里写明用的是哪个;父会话的模型不变', async () => {
    expect(await open({ model: 'counted' })).toContain('用的是 fake/fake-counted')
    const thread = await backend.sessions.open(threads()[0].meta.id)
    expect(thread.task().settings).toMatchObject({ providerId: 'fake', modelId: 'fake-counted' })
    expect(project.task().settings.modelId).toBe('fake-1')
  })

  it('对得上好几个、或一个都对不上:不开线程,列出能用的和价格', async () => {
    const several = await open({ model: 'fake' })
    expect(several).toContain('fake/fake-1')
    expect(several).toContain('fake/fake-counted(每百万 token 输入 $3、输出 $6)')
    const none = await open({ model: '没有这个' })
    expect(none).toContain('没有叫「没有这个」的模型')
    expect(none).toContain('fake/fake-counted')
    expect(threads()).toHaveLength(0)
  })

  it('不写 model 和以前一样', async () => {
    expect(await open({})).not.toContain('用的是')
    const thread = await backend.sessions.open(threads()[0].meta.id)
    expect(thread.fold().meta.settings.model).toBeUndefined()
  })

  it('fork 时换模型:不带父会话的思考档,那是给原来的模型挑的', async () => {
    await project.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' }, thinking: 'high' } })
    expect(await open({ context: 'fork', model: 'fake/fake-1' })).toContain('用的是 fake/fake-1')
    const thread = await backend.sessions.open(threads()[0].meta.id)
    expect(thread.fold().meta.settings.thinking).toBeUndefined()
  })
})

describe('按名字对模型', () => {
  const model = (providerId: string, modelId: string) => ({ providerId, providerName: providerId.toUpperCase(), modelId, price: null })
  const models = [model('claude', 'haiku-5'), model('claude', 'sonnet-5'), model('router', 'sonnet-5'), model('claude', 'sonnet-5-long')]

  it('全名最优先,其次是整个模型 id,再次是每个词都出现', () => {
    expect(pickModel('claude/sonnet-5', models)).toEqual({ found: models[1] })
    expect(pickModel('HAIKU', models)).toEqual({ found: models[0] })
    expect(pickModel('claude long', models)).toEqual({ found: models[3] })
  })

  it('同一个模型 id 有两家提供时不替人选', () => {
    expect(pickModel('sonnet-5', models)).toEqual({ found: null, candidates: [models[1], models[2]] })
  })

  it('每个词都要对得上,一个都没有就答空', () => {
    expect(pickModel('claude gpt', models)).toEqual({ found: null, candidates: [] })
  })
})
