import { describe, expect, it } from 'vitest'
import type { StreamFrame } from '@onething/contract/contract-define'
import { Transport, TransportError } from '../client-next-transport.js'

function sseResponse(chunks: readonly string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

describe('Transport', () => {
  it('事件流按 SSE 切帧,一帧的 JSON 跨两块也拼得完整;带 session 与 after、带 Bearer', async () => {
    const seen: Array<{ url: string; authorization: string }> = []
    const transport = new Transport({
      baseUrl: 'http://backend',
      token: 't0k',
      fetch: async (url, init) => {
        seen.push({ url: String(url), authorization: (init?.headers as Record<string, string>).authorization })
        return sseResponse([
          'event: record\ndata: {"kind":"record","sessionId":"s1","record":{"a":1}}\n\nevent: signal\ndata: {"kind":"sig',
          'nal","name":"part.chunk","payload":{"b":2}}\n\nevent: ready\ndata: {"kind":"ready","pid":7}\n\n',
        ])
      },
    })
    const frames: StreamFrame[] = []
    for await (const frame of transport.stream({ sessionId: 's1', after: 3 })) frames.push(frame)
    expect(frames).toEqual([
      { kind: 'record', sessionId: 's1', record: { a: 1 } },
      { kind: 'signal', name: 'part.chunk', payload: { b: 2 } },
      { kind: 'ready', pid: 7 },
    ])
    expect(seen).toEqual([{ url: 'http://backend/api/stream?session=s1&after=3', authorization: 'Bearer t0k' }])
  })

  it('rpc:ok 答 output;ok: false 抛契约错误码;连不上抛 TransportError', async () => {
    const ok = new Transport({ baseUrl: 'http://backend', token: 't', fetch: async () => jsonResponse({ ok: true, output: { n: 1 } }) })
    expect(await ok.rpc('session', 'query', 'get', { sessionId: 'x' })).toEqual({ n: 1 })
    const failed = new Transport({ baseUrl: 'http://backend', token: 't', fetch: async () => jsonResponse({ ok: false, error: { code: 'SESSION_NOT_FOUND', message: '没有' } }) })
    await expect(failed.rpc('session', 'query', 'get', {})).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    const down = new Transport({ baseUrl: 'http://backend', token: 't', fetch: async () => { throw new Error('ECONNREFUSED') } })
    await expect(down.rpc('session', 'query', 'get', {})).rejects.toBeInstanceOf(TransportError)
  })
})
