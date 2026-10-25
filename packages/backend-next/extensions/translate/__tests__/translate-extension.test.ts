import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { translateContract } from '@onething/contract/translate'
import { Client, Transport } from '@onething/client-next/client-next'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { translateExtension } from '../translate-extension.js'

let root: string
let backend: Backend
let fake: FakeProviderExports['provider']
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-translate-'))
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, translateExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('自动翻译扩展', () => {
  it('缺省关着:一轮答完不多请一次模型,也不记译文', async () => {
    expect(backend.settings.get('translate')).toMatchObject({ enabled: false })
    fake.script([{ parts: [{ kind: 'text', text: '你好' }] }])
    const session = await backend.sessions.create({ workdir: root })
    await session.send({ text: '打个招呼' })
    await session.idle()
    await backend.host.settled()
    expect(fake.requests).toHaveLength(1)
    expect((await session.records()).some((r) => r.type === 'ext/translate/result')).toBe(false)
  })

  it('打开之后每轮结束后译成目标语言:记 ext/translate/result(messageId = 助手消息)、发 translate.changed、查询读回;原文不动;设置关掉就不译', async () => {
    await backend.settings.patch('translate', { enabled: true })
    const signals: unknown[] = []
    backend.signals.on('translate.changed', (payload) => signals.push(payload))
    fake.script([
      { parts: [{ kind: 'text', text: '你好,世界' }] },
      { parts: [{ kind: 'text', text: 'Hello, world' }] },
    ])
    const session = await backend.sessions.create({ workdir: root })
    const sent = await session.send({ text: '打个招呼' })
    await session.idle()
    await backend.host.settled()
    const translateRequest = fake.requests[1]
    expect(translateRequest?.system).toMatch(/into en/)
    expect(translateRequest?.messages[0]?.content[0]).toEqual({ kind: 'text', text: '你好,世界' })
    const results = (await session.records()).filter((r) => r.type === 'ext/translate/result')
    expect(results.map((r) => r.data)).toEqual([{ messageId: sent.runId, runId: sent.runId, target: 'en', text: 'Hello, world' }])
    expect(signals).toEqual([{ sessionId: session.id, messageId: sent.runId }])
    const assistant = session.fold().messages.find((m) => m.role === 'assistant')
    expect(assistant?.role === 'assistant' && assistant.parts[0]?.kind === 'text' ? assistant.parts[0].content : null).toBe('你好,世界')

    const address = backend.address()!
    const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
    expect(await client.of(translateContract).queries.get({ sessionId: session.id })).toEqual({ items: [{ messageId: sent.runId, runId: sent.runId, target: 'en', text: 'Hello, world' }] })
    await expect(client.of(translateContract).queries.get({ sessionId: 'ghost' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })

    await backend.settings.patch('translate', { enabled: false })
    fake.script([{ parts: [{ kind: 'text', text: '再见' }] }])
    await session.send({ text: '再见' })
    await session.idle()
    await backend.host.settled()
    expect(fake.requests).toHaveLength(3)
    expect((await session.records()).filter((r) => r.type === 'ext/translate/result')).toHaveLength(1)
  })
})
