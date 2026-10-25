import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@onething/client-next/client-next-client'
import { Transport } from '@onething/client-next/client-next-transport'
import type { StreamFrame } from '@onething/contract/contract-define'
import { sessionContract } from '@onething/contract/session'
import { foldAll } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import { pageOf } from '@onething/contract/session-turns'
import { describe, expect, it } from 'vitest'
import type { ChatRegistryHooks, ChatRoster, ChatSource } from '../chat-backend'
import { NextChatBackend } from './chat-backend-next'
import { NextStream } from './next-stream'

/**
 * 新后端那一套聊天实现的「又接上了」(S4-b 笔 4):在册的当场补,停靠池里的排队逐台补、同时最多一发,排到之前被
 * 取回来的那台自己当场补、排到它时不再补。流是真 `NextStream` + 真 `Transport`(假 fetch 由测试推帧),会话调用是
 * 真 `Client` + 真 `Transport`(假 fetch 按住每一发 `ledger`,记下此刻在飞几发)。
 */

const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')
const BASIC = readFileSync(path.join(FIXTURES, 'basic-turn.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as SealedSessionRecord)

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return
    await tick()
  }
  throw new Error(`等不到:${label}`)
}

function fakeStreamServer() {
  const bodies: Array<{ push(frame: StreamFrame): void; end(): void }> = []
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
    const encoder = new TextEncoder()
    init?.signal?.addEventListener('abort', () => {
      try {
        controller.error(new DOMException('aborted', 'AbortError'))
      } catch {
        // 已经关了。
      }
    })
    bodies.push({ push: (frame) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`)), end: () => controller.close() })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  const transport = new Transport({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch })
  return {
    stream: new NextStream({ transport: async () => transport, onTransportChange: () => () => undefined, retryMs: [0], sleep: () => tick() as Promise<void> }),
    body: async (n: number) => {
      await until(() => bodies[n] !== undefined, `第 ${n} 条流`)
      return bodies[n]!
    },
  }
}

/** 每一发 `ledger` 都按住,由测试逐发放行;记下哪条会话在什么次序上问过、此刻在飞的有哪几条。 */
function fakeSessions() {
  const order: string[] = []
  const flying = new Set<string>()
  const releases = new Map<string, () => void>()
  let peakDocked = 0
  const docked = new Set<string>()
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const name = String(url).replace(/^.*\/api\/session\//, '')
    const input = JSON.parse(String(init?.body ?? '{}')) as { sessionId: string }
    // 起底取最新那一页(笔 11:`session.page`,按契约的 `pageOf` 切整份)。
    if (name === 'page') return new Response(JSON.stringify(pageOf(foldAll(input.sessionId, BASIC), ROOT_BRANCH_ID, { limit: 24 })), { status: 200 })
    if (name !== 'ledger') return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: name } }), { status: 404 })
    order.push(input.sessionId)
    flying.add(input.sessionId)
    peakDocked = Math.max(peakDocked, [...flying].filter((id) => docked.has(id)).length)
    await new Promise<void>((resolve) => releases.set(input.sessionId, resolve))
    flying.delete(input.sessionId)
    return new Response(JSON.stringify({ records: [] }), { status: 200 })
  }
  const client = new Client(new Transport({ baseUrl: 'http://127.0.0.1:2', token: 't', fetch }))
  return {
    api: async () => client.of(sessionContract),
    order,
    flying,
    docked,
    peakDocked: () => peakDocked,
    release: (sessionId: string) => {
      releases.get(sessionId)?.()
      releases.delete(sessionId)
    },
  }
}

async function setup(presentIds: string[], dockedIds: string[]) {
  const server = fakeStreamServer()
  const sessions = fakeSessions()
  for (const id of dockedIds) sessions.docked.add(id)
  const backend = new NextChatBackend({ stream: () => server.stream, machine: { api: sessions.api, raf: (run) => run() } })
  const machines = new Map<string, ChatSource>()
  const present = new Set(presentIds)
  const roster: ChatRoster = {
    find: (id) => machines.get(id),
    live: () => [...machines.values()],
    present: () => [...present].map((id) => machines.get(id)!),
  }
  const hooks: ChatRegistryHooks = {
    ensureSubscribed: () => backend.attach(roster),
    openCurrent: async () => undefined,
    resetAll: () => undefined,
    announceRunEnded: () => undefined,
  }
  for (const id of [...presentIds, ...dockedIds]) machines.set(id, backend.createMachine(id, hooks))
  const opened = Promise.all([...machines.values()].map((machine) => machine.open()))
  const first = await server.body(0)
  first.push({ kind: 'ready', pid: 1 })
  await opened
  /** 流断了又接上(第二次 ready,`first: false`)。 */
  const reconnect = async () => {
    first.end()
    const second = await server.body(1)
    second.push({ kind: 'ready', pid: 1 })
  }
  return { server, sessions, backend, machines, present, reconnect }
}

describe('NextChatBackend:又接上了', () => {
  it('在册的当场补;停靠的排队逐台补,同时最多一发,一台补完才轮下一台', async () => {
    const { sessions, reconnect, server } = await setup(['A'], ['B', 'C', 'D'])
    await reconnect()
    await until(() => sessions.order.length === 2, '在册的与第一台停靠的')
    expect(sessions.order).toEqual(['A', 'B'])
    await tick()
    expect(sessions.order).toEqual(['A', 'B'])
    sessions.release('B')
    await until(() => sessions.order.length === 3, '第二台停靠的')
    expect(sessions.order.at(-1)).toBe('C')
    sessions.release('A')
    sessions.release('C')
    await until(() => sessions.order.length === 4, '第三台停靠的')
    expect(sessions.order.at(-1)).toBe('D')
    sessions.release('D')
    await until(() => sessions.flying.size === 0, '都补完')
    expect(sessions.peakDocked()).toBe(1)
    expect(sessions.order).toEqual(['A', 'B', 'C', 'D'])
    server.stream.close()
  })

  it('排到之前被取回来的那台自己当场补(不等队),排到它时不再补;排到时已经拆掉的那台直接跳过', async () => {
    const { sessions, reconnect, machines, present, server } = await setup([], ['B', 'C', 'D'])
    await reconnect()
    await until(() => sessions.order.length === 1, '第一台停靠的')
    expect(sessions.order).toEqual(['B'])
    present.add('D')
    void machines.get('D')!.open()
    await until(() => sessions.order.length === 2, '取回来的那台当场补')
    expect(sessions.order).toEqual(['B', 'D'])
    machines.get('C')!.dispose()
    sessions.release('D')
    sessions.release('B')
    await until(() => sessions.flying.size === 0, '队排完')
    await tick()
    await tick()
    expect(sessions.order).toEqual(['B', 'D'])
    server.stream.close()
  })
})

describe('NextChatBackend:分推送', () => {
  it('tool.output 按载荷里的 sessionId 分给那一台(笔 6a):它在跑的那张卡挂上尾巴;没有收件人的那一批不落到别人身上', async () => {
    const { server, machines } = await setup(['A', 'B'], [])
    const body = await server.body(0)
    let seq = BASIC.length
    const push = (type: string, data: Record<string, unknown>) => body.push({ kind: 'record', sessionId: 'A', record: { seq: (seq += 1), time: 9000 + seq, type, data } })
    push('message/user', { id: 'm2', branchId: 'main', content: '跑', attachments: [], source: 'user' })
    push('run/start', { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'A', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } })
    push('toolCall/call', { runId: 'r2', requestIndex: 0, id: 'b1', toolId: 'bash', args: { command: 'seq 1 2' } })
    const callOf = (id: string) => machines.get(id)!.getState().messages.at(-1)?.toolCalls?.[0]
    await until(() => callOf('A')?.status === 'executing', 'A 的那次调用在跑')
    body.push({ kind: 'signal', name: 'tool.output', payload: { sessionId: 'A', runId: 'r2', toolCallId: 'b1', seq: 1, text: '1\r\n2\r\n' } })
    body.push({ kind: 'signal', name: 'tool.output', payload: { sessionId: 'Z', runId: 'r9', toolCallId: 'b1', seq: 1, text: 'x\r\n' } })
    await until(() => callOf('A')?.progress !== undefined, 'A 的卡挂上尾巴')
    expect(callOf('A')?.progress).toEqual({ outputTail: '1\n2' })
    expect(callOf('B')).toBeUndefined()
    server.stream.close()
  })
})
