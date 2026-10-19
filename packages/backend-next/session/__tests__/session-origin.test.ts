import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { defineExtension, type ExtensionSessionsApi } from '@onething/backend-next/extension'
import { buildWorld, type World } from './session-world.js'
import { RELAY_EXTENSION_ID, relayCall, relayExtension, type RelayExports } from './session-relay-tools.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const dataOf = (records: readonly SealedSessionRecord[], type: SealedSessionRecord['type']): unknown[] => records.filter((r) => r.type === type).map((r) => r.data)

async function idleAll(w: World, ids: readonly string[]): Promise<void> {
  for (let round = 0; round < 3; round++) {
    for (const id of ids) {
      if (w.sessions.exists(id)) await (await w.sessions.open(id)).idle()
    }
  }
}

describe('来源 origin:最初是谁在哪个会话说的', () => {
  it('人直接说的话是根:message/user 不写 origin、折出来是它自己;run/start 的 origin 是触发它的那条消息', async () => {
    const w = world = await buildWorld()
    const c = await w.sessions.create({ id: 'C' })
    const sent = await c.send({ text: '你好' })
    await c.idle()
    const records = await c.records()
    expect(dataOf(records, 'message/user')[0]).not.toHaveProperty('origin')
    expect(dataOf(records, 'run/start')[0]).toMatchObject({ origin: { sessionId: 'C', messageId: sent.messageId } })
    const [user, run] = c.fold().messages as [FoldedUserMessage, FoldedAssistantMessage]
    expect(user.origin).toEqual({ sessionId: 'C', messageId: sent.messageId })
    expect(run.origin).toEqual({ sessionId: 'C', messageId: sent.messageId })
  }, 20_000)

  it('三跳 C → P → T:P 的工具里 api.sessions.send 的消息、P 的工具里 api.sessions.create 的子会话与发给它的话、子会话里跑的轮,origin 都是 C 里那句原话;扩展接口里没有 origin 这个入参', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const c = await w.sessions.create({ id: 'C', title: '微信 C' })
    await w.sessions.create({ id: 'P', title: '项目 P' })
    const sent = await c.send({ text: relayCall('relay_send', { to: 'P', text: relayCall('relay_open', { title: '线程 T', text: 'hi' }) }) })
    const root = { sessionId: 'C', messageId: sent.messageId }
    await idleAll(w, ['C', 'P'])
    const t = w.sessions.list().find((row) => row.meta.title === '线程 T')
    expect(t).toBeDefined()
    await idleAll(w, ['C', 'P', t!.meta.id])
    const p = await w.sessions.open('P')
    expect(dataOf(await p.records(), 'message/user')).toEqual([expect.objectContaining({ source: `ext:${RELAY_EXTENSION_ID}`, origin: root })])
    expect(dataOf(await p.records(), 'run/start')).toEqual([expect.objectContaining({ origin: root })])
    const thread = await w.sessions.open(t!.meta.id)
    expect(dataOf(await thread.records(), 'session/created')).toEqual([expect.objectContaining({ origin: root })])
    expect(thread.fold().meta.origin).toEqual(root)
    expect(dataOf(await thread.records(), 'message/user')).toEqual([expect.objectContaining({ content: 'hi', origin: root })])
    expect(dataOf(await thread.records(), 'run/start')).toEqual([expect.objectContaining({ origin: root })])
    expect((thread.fold().messages[1] as FoldedAssistantMessage).status).toBe('completed')
    expectTypeOf<NonNullable<Parameters<ExtensionSessionsApi['send']>[2]>>().not.toHaveProperty('origin')
    expectTypeOf<Parameters<ExtensionSessionsApi['create']>[0]>().not.toHaveProperty('origin')
    expectTypeOf<Parameters<ExtensionSessionsApi['notify']>[1]>().not.toHaveProperty('origin')
  }, 20_000)

  it('工具之外调用是根:工具返回之后定时器里发的、工具发话时被叫到的 observe 里发的,都不带工具那一轮的 origin', async () => {
    const observed: { sent: Promise<unknown> | null } = { sent: null }
    const watcher = defineExtension({
      manifest: { id: 'watcher', name: '看 P 的消息', version: '0', description: 'P 收到消息时往 Q 发一句' },
      activate(api) {
        api.sessions.observe(({ sessionId, record }) => {
          if (sessionId === 'P' && record.type === 'message/user' && observed.sent === null) observed.sent = api.sessions.send('Q', '看见 P 收到话了')
        })
      },
    })
    const w = world = await buildWorld({ extensions: [relayExtension, watcher] })
    for (const id of ['C', 'C2', 'P', 'Q', 'L']) await w.sessions.create({ id })
    await (await w.sessions.open('C')).send({ text: relayCall('relay_send', { to: 'P', text: '在工具里发的' }) })
    await (await w.sessions.open('C2')).send({ text: relayCall('relay_later', { to: 'L', text: '工具返回后才发的' }) })
    await idleAll(w, ['C', 'C2', 'P', 'Q'])
    const later = (w.host.exportsOf(RELAY_EXTENSION_ID) as RelayExports).later
    expect(later).toHaveLength(1)
    await Promise.all(later)
    await observed.sent
    await idleAll(w, ['C', 'C2', 'P', 'Q', 'L'])
    for (const id of ['Q', 'L']) {
      const session = await w.sessions.open(id)
      const [message] = dataOf(await session.records(), 'message/user') as Array<{ id: string }>
      expect(message).not.toHaveProperty('origin')
      expect(dataOf(await session.records(), 'run/start')).toEqual([expect.objectContaining({ origin: { sessionId: id, messageId: message.id } })])
    }
    expect(dataOf(await (await w.sessions.open('P')).records(), 'message/user')[0]).toHaveProperty('origin.sessionId', 'C')
  }, 20_000)

  it('界面经契约 session.send 发的是根:入参带 origin 被丢掉(不报错、不落账);session.create 带 origin 整条拒(INVALID_INPUT)', async () => {
    const w = world = await buildWorld({ http: true })
    const transport = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).transport
    await expect(transport.call('session', 'create', { title: '冒充', origin: { sessionId: 'X', messageId: 'x' } })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await w.sessions.create({ id: 'U' })
    const { messageId } = await transport.call('session', 'send', { sessionId: 'U', text: '冒充别人', origin: { sessionId: 'X', messageId: 'x' } }) as { messageId: string }
    const u = await w.sessions.open('U')
    await u.idle()
    expect(dataOf(await u.records(), 'message/user')[0]).not.toHaveProperty('origin')
    expect(dataOf(await u.records(), 'run/start')[0]).toMatchObject({ origin: { sessionId: 'U', messageId } })
  }, 20_000)
})
