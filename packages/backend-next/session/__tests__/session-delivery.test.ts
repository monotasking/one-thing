import { afterEach, describe, expect, it } from 'vitest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { Session } from '../session-commands.js'
import type { SendResult } from '../session-delivery.js'
import { RELAY_EXTENSION_ID, relayCall, relayExtension, type RelayExports } from './session-relay-tools.js'
import { buildWorld, type World } from './session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const DELIVERY_RECORDS = new Set<SealedSessionRecord['type']>(['message/user', 'notice/posted', 'run/start', 'run/end'])

async function ledgerLines(session: Session, names: ReadonlyMap<string, string>): Promise<string[]> {
  const named = (id: string): string => names.get(id) ?? '?'
  return (await session.records()).filter((record) => DELIVERY_RECORDS.has(record.type)).map((record) => {
    switch (record.type) {
      case 'message/user': {
        const { id, source, origin, queuedFor } = record.data
        return [`消息 ${named(id)}`, source, origin === undefined ? '来源=自己' : `来源=${origin.sessionId}`, ...(queuedFor === undefined ? [] : [`排给 ${named(queuedFor)}`])].join(' ')
      }
      case 'notice/posted': return `通知 ${record.data.kind} 来自 ${record.data.from.sessionId}:${record.data.from.by}`
      case 'run/start': return `开始 ${named(record.data.runId)} 因为 ${named(record.data.userMessageId)}`
      case 'run/end': return `结束 ${named(record.data.runId)} ${record.data.outcome}`
      default: return record.type
    }
  })
}

async function callFrom(w: World, from: string, tool: string, args: Record<string, unknown>): Promise<string> {
  const source = await w.sessions.open(from)
  const callId = `call-${(await source.records()).length}`
  w.fake.script([{ toolCalls: [{ id: callId, name: tool, args }] }, { parts: [{ kind: 'text', text: '办了' }] }])
  await source.send({ text: '去办' })
  await source.idle()
  const result = (await source.records()).find((record) => record.type === 'toolCall/result' && record.data.id === callId)
  if (result?.type !== 'toolCall/result' || !('text' in result.data.result) || typeof result.data.result.text !== 'string') throw new Error(`${from} 的 ${tool} 没有结果`)
  return result.data.result.text
}

describe('话送进一个会话', () => {
  it('账本逐条:插话并进当前轮,别处来的排成下一轮,通知只放着不起轮;每一轮的回复抄回各自的来源', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    for (const id of ['C', 'D']) await w.sessions.create({ id })
    const s = await w.sessions.create({ id: 'S' })
    const { gate } = w.host.exportsOf(RELAY_EXTENSION_ID) as RelayExports
    const opened = await s.send({ text: relayCall('relay_wait', {}) })
    await gate.reached
    const queued = JSON.parse(await callFrom(w, 'C', 'relay_send', { to: 'S', text: 'C 的活' })) as SendResult
    await callFrom(w, 'D', 'relay_notify', { to: 'S', text: 'D 的状态' })
    const steered = await s.send({ text: '插一句' })
    gate.open()
    await s.idle()
    const names = new Map([[opened.messageId, '开头'], [opened.runId, '第一轮'], [queued.messageId, 'C 的活'], [queued.runId, '第二轮'], [steered.messageId, '插话']])
    expect(await ledgerLines(s, names)).toEqual([
      '消息 开头 user 来源=自己',
      '开始 第一轮 因为 开头',
      '消息 C 的活 ext:relay 来源=C 排给 第二轮',
      '通知 status 来自 D:ext:relay',
      '消息 插话 user 来源=自己',
      '结束 第一轮 completed',
      '开始 第二轮 因为 C 的活',
      '结束 第二轮 completed',
    ])
    expect((await ledgerLines(await w.sessions.open('C'), names)).at(-1)).toBe('通知 reply 来自 S:core')
    expect((await ledgerLines(await w.sessions.open('D'), names)).filter((line) => line.startsWith('通知'))).toEqual([])
  }, 20_000)
})
