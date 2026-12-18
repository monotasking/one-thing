import { afterEach, describe, expect, it } from 'vitest'
import type { ModelMessage } from '@onething/contract/stages'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { SendResult } from '../session-delivery.js'
import { buildWorld, type World } from './session-world.js'
import { RELAY_EXTENSION_ID, relayCall, relayExtension, type RelayExports } from './session-relay-tools.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const userTexts = (messages: readonly ModelMessage[]): string[] => messages.filter((m) => m.role === 'user').flatMap((m) => m.content.flatMap((p) => (p.kind === 'text' ? [p.text] : [])))

const runStarts = (records: readonly SealedSessionRecord[]): Array<{ runId: string; userMessageId: string }> =>
  records.flatMap((r) => (r.type === 'run/start' ? [{ runId: r.data.runId, userMessageId: r.data.userMessageId }] : []))

const runEnds = (records: readonly SealedSessionRecord[]): Array<[string, string]> =>
  records.flatMap((r) => (r.type === 'run/end' ? [[r.data.runId, r.data.outcome] as [string, string]] : []))

async function waitFor(condition: () => boolean, attempts = 1000): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function sendFrom(w: World, from: string, to: string, text: string): Promise<SendResult> {
  const source = await w.sessions.open(from)
  const callId = `relay-${(await source.records()).length}`
  w.fake.script([{ toolCalls: [{ id: callId, name: 'relay_send', args: { to, text } }] }, { parts: [{ kind: 'text', text: '转过去了' }] }])
  await source.send({ text: '帮我转一句' })
  await source.idle()
  const result = (await source.records()).find((r) => r.type === 'toolCall/result' && r.data.id === callId)
  if (result?.type !== 'toolCall/result' || !('text' in result.data.result) || typeof result.data.result.text !== 'string') throw new Error(`${from} 的 relay_send 没有结果`)
  return JSON.parse(result.data.result.text) as SendResult
}

describe('不同来源不合并', () => {
  it('会话忙时:同一个会话来的话照旧并进当前轮;别的会话来的先落账、预铸 runId、queued true,当前轮看不到它;当前轮结束后按到达顺序单独起一轮,runId 是预铸的那个;排队时同一个会话的后续消息并进它那一轮', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    for (const id of ['C', 'D']) await w.sessions.create({ id })
    const s = await w.sessions.create({ id: 'S' })
    await s.send({ text: relayCall('relay_wait', {}) })
    await waitFor(() => s.fold().messages.some((m) => m.role === 'assistant' && m.parts.some((p) => p.kind === 'tool' && p.toolId === 'relay_wait')))
    const fromC = await sendFrom(w, 'C', 'S', 'C 说的第一句')
    const fromD = await sendFrom(w, 'D', 'S', 'D 说的')
    const fromCAgain = await sendFrom(w, 'C', 'S', 'C 那边再补一句')
    const steered = await s.send({ text: 'S 自己插一句' })
    expect(steered).toMatchObject({ steered: true, queued: false })
    expect(fromC).toMatchObject({ steered: false, queued: true })
    expect(fromD).toMatchObject({ steered: false, queued: true })
    expect(fromCAgain).toMatchObject({ steered: false, queued: true, runId: fromC.runId })
    expect(fromD.runId).not.toBe(fromC.runId)
    const before = await s.records()
    expect(before.flatMap((r) => (r.type === 'message/user' && r.data.queuedFor !== undefined ? [[r.data.id, r.data.queuedFor]] : [])))
      .toEqual([[fromC.messageId, fromC.runId], [fromD.messageId, fromD.runId], [fromCAgain.messageId, fromC.runId]])
    expect(runStarts(before)).toHaveLength(1)

    const requestsBefore = w.fake.requests.length
    ;(w.host.exportsOf(RELAY_EXTENSION_ID) as RelayExports).gate.open()
    await s.idle()
    const records = await s.records()
    const starts = runStarts(records)
    expect(starts.slice(1)).toEqual([{ runId: fromC.runId, userMessageId: fromC.messageId }, { runId: fromD.runId, userMessageId: fromD.messageId }])
    expect(runEnds(records)).toEqual([[starts[0].runId, 'completed'], [fromC.runId, 'completed'], [fromD.runId, 'completed']])
    const [current, cTurn, dTurn] = w.fake.requests.slice(requestsBefore)
    expect(userTexts(current.messages)).toEqual([relayCall('relay_wait', {}), 'S 自己插一句'])
    expect(userTexts(cTurn.messages)).toEqual([relayCall('relay_wait', {}), 'S 自己插一句', 'C 说的第一句', 'C 那边再补一句'])
    expect(userTexts(dTurn.messages)).toEqual([relayCall('relay_wait', {}), 'S 自己插一句', 'C 说的第一句', 'C 那边再补一句', 'D 说的'])
    expect(cTurn.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'user'])
  }, 20_000)

  it('中止只停当前这一轮:模型没读到的插话先接着开一轮,排队的再照常按顺序起、收场 completed', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    await w.sessions.create({ id: 'C' })
    const s = await w.sessions.create({ id: 'S' })
    await s.send({ text: '!hang' })
    await waitFor(() => w.fake.requests.length === 1)
    const queued = await sendFrom(w, 'C', 'S', '排着队的')
    expect(await s.send({ text: '插一句' })).toMatchObject({ steered: true, queued: false })
    expect(s.abort('user')).toBe(true)
    await s.idle()
    const records = await s.records()
    const starts = runStarts(records)
    expect(starts.map((start) => start.runId)).toEqual([expect.any(String), expect.any(String), queued.runId])
    expect(runEnds(records)).toEqual([[starts[0].runId, 'aborted'], [starts[1].runId, 'completed'], [queued.runId, 'completed']])
  }, 20_000)

  it('后端在排队时收尾:收尾不起排队的轮;重开会话时接着按顺序起,runId 还是预铸的那个', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    await w.sessions.create({ id: 'C' })
    const s = await w.sessions.create({ id: 'S' })
    await s.send({ text: '!hang' })
    await waitFor(() => w.fake.requests.length === 1)
    const queued = await sendFrom(w, 'C', 'S', '重启前排的')
    const again = world = await w.reopen()
    const reopened = await again.sessions.open('S')
    await reopened.idle()
    const records = await reopened.records()
    const starts = runStarts(records)
    expect(starts.map((start) => start.runId)).toEqual([expect.any(String), queued.runId])
    expect(runEnds(records)).toEqual([[starts[0].runId, 'aborted'], [queued.runId, 'completed']])
  }, 20_000)
})
