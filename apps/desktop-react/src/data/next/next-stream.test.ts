import { Transport } from '@onething/client-next/client-next-transport'
import type { StreamFrame } from '@onething/contract/contract-define'
import { describe, expect, it } from 'vitest'
import { NextStream, type NextStreamStatus } from './next-stream'

/**
 * `NextStream`(S4-b 笔 2):一条全局流,记录按会话、信号按名字分发,`ready` 那一拍叫醒等着的人,
 * 断了退避重连。传输是真 `Transport`(client-next 的那一只),只把 fetch 换成假的:每打一次
 * `/api/stream` 交出下一条由测试推帧的 SSE 应答体。
 */

interface FakeStreamBody {
  push(frame: StreamFrame): void
  end(): void
}

function fakeServer() {
  const bodies: FakeStreamBody[] = []
  const waiting: Array<(body: FakeStreamBody) => void> = []
  let calls = 0
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (!url.endsWith('/api/stream')) throw new Error(`没有这个假接口:${url}`)
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer t')
    calls += 1
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
    const encoder = new TextEncoder()
    const body: FakeStreamBody = {
      push: (frame) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`)),
      end: () => controller.close(),
    }
    init?.signal?.addEventListener('abort', () => {
      try {
        controller.error(new DOMException('aborted', 'AbortError'))
      } catch {
        // 已经关了。
      }
    })
    bodies.push(body)
    waiting.splice(0).forEach((wake) => wake(body))
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return {
    transport: new Transport({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch }),
    calls: () => calls,
    /** 第 n 条流(从 0 数);还没打过就等它被打。 */
    body: (n: number): Promise<FakeStreamBody> =>
      bodies[n] ? Promise.resolve(bodies[n]!) : new Promise((resolve) => waiting.push(() => bodies[n] && resolve(bodies[n]!))),
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return
    await tick()
  }
  throw new Error(`等不到:${label}`)
}

function streamOver(server: ReturnType<typeof fakeServer>): NextStream {
  return new NextStream({ transport: async () => server.transport, retryMs: [0], sleep: () => tick() as Promise<void> })
}

describe('NextStream', () => {
  it('第一个订阅者把流拉起来;后来的订阅者挂在同一条上(只打一次 /api/stream)', async () => {
    const server = fakeServer()
    const stream = streamOver(server)
    expect(stream.status()).toBe('idle')
    stream.onRecord(() => undefined)
    stream.onSignal('part.chunk', () => undefined)
    const ready = stream.ready()
    const body = await server.body(0)
    body.push({ kind: 'ready', pid: 1 })
    await ready
    expect(stream.status()).toBe('live')
    expect(server.calls()).toBe(1)
    stream.close()
  })

  it('谁先订都行:先 ready() 再 onRecord,与反过来一样,记录照样到', async () => {
    const server = fakeServer()
    const stream = streamOver(server)
    const ready = stream.ready()
    const body = await server.body(0)
    body.push({ kind: 'ready', pid: 1 })
    await ready
    const got: Array<[string, number]> = []
    stream.onRecord((sessionId, record) => got.push([sessionId, record.seq]))
    body.push({ kind: 'record', sessionId: 's1', record: { seq: 7, time: 1, type: 'session/renamed', data: { title: 'x', by: 'user' } } })
    await until(() => got.length === 1, '记录分发')
    expect(got).toEqual([['s1', 7]])
    stream.close()
  })

  it('记录按会话交给每一个记录订阅者;信号只交给订了那个名字的', async () => {
    const server = fakeServer()
    const stream = streamOver(server)
    const records: string[] = []
    const chunks: unknown[] = []
    const notices: unknown[] = []
    stream.onRecord((sessionId) => records.push(`a:${sessionId}`))
    stream.onRecord((sessionId) => records.push(`b:${sessionId}`))
    stream.onSignal('part.chunk', (payload) => chunks.push(payload))
    stream.onSignal('session.notice', (payload) => notices.push(payload))
    const body = await server.body(0)
    body.push({ kind: 'ready', pid: 1 })
    body.push({ kind: 'record', sessionId: 's2', record: { seq: 1, time: 1, type: 'ledger/opened', data: {} } })
    body.push({ kind: 'signal', name: 'part.chunk', payload: { sessionId: 's2', text: 'hi' } })
    body.push({ kind: 'job', jobId: 'j', record: {} })
    await until(() => chunks.length === 1 && records.length === 2, '分发')
    expect(records).toEqual(['a:s2', 'b:s2'])
    expect(chunks).toEqual([{ sessionId: 's2', text: 'hi' }])
    expect(notices).toEqual([])
    stream.close()
  })

  it('一个订阅者炸掉不拖累下一个,也不把读循环带走', async () => {
    const server = fakeServer()
    const stream = streamOver(server)
    const got: number[] = []
    stream.onRecord(() => {
      throw new Error('炸')
    })
    stream.onRecord((_, record) => got.push(record.seq))
    const body = await server.body(0)
    body.push({ kind: 'record', sessionId: 's', record: { seq: 1, time: 1, type: 'x', data: {} } })
    body.push({ kind: 'record', sessionId: 's', record: { seq: 2, time: 1, type: 'x', data: {} } })
    await until(() => got.length === 2, '两条都到')
    expect(server.calls()).toBe(1)
    stream.close()
  })

  it('断了就重连:状态 connecting → live → reconnecting → live,`onReady` 第二次是 first:false,ready() 等的是下一次', async () => {
    const server = fakeServer()
    const stream = streamOver(server)
    const statuses: NextStreamStatus[] = []
    const readies: boolean[] = []
    stream.onStatusChange((next) => statuses.push(next))
    stream.onReady(({ first }) => readies.push(first))
    const first = await server.body(0)
    first.push({ kind: 'ready', pid: 1 })
    await until(() => readies.length === 1, '第一次 ready')
    first.end()
    const second = await server.body(1)
    const again = stream.ready()
    await until(() => stream.status() === 'reconnecting', '进重连态')
    second.push({ kind: 'ready', pid: 1 })
    await again
    expect(readies).toEqual([true, false])
    expect(statuses).toEqual(['connecting', 'live', 'reconnecting', 'live'])
    expect(server.calls()).toBe(2)
    stream.close()
  })

  it('close() 之后是终态:不再重连,状态 closed', async () => {
    const server = fakeServer()
    const stream = streamOver(server)
    stream.onRecord(() => undefined)
    const body = await server.body(0)
    body.push({ kind: 'ready', pid: 1 })
    await until(() => stream.status() === 'live', 'live')
    stream.close()
    await tick()
    await tick()
    expect(stream.status()).toBe('closed')
    expect(server.calls()).toBe(1)
  })
})
