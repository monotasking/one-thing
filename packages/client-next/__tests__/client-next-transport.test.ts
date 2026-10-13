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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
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

  it('call:一条命令一条路径,请求体就是入参、2xx 的应答体就是出参(null 也是出参);非 2xx 的 error.code 抛成契约错误;连不上抛 TransportError', async () => {
    const seen: Array<{ url: string; body: string }> = []
    const ok = new Transport({
      baseUrl: 'http://backend',
      token: 't',
      fetch: async (url, init) => {
        seen.push({ url: String(url), body: String(init?.body) })
        return jsonResponse(seen.length === 1 ? { n: 1 } : null)
      },
    })
    expect(await ok.call('session', 'get', { sessionId: 'x' })).toEqual({ n: 1 })
    expect(await ok.call('session', 'inFlight', { sessionId: 'x' })).toBeNull()
    expect(seen).toEqual([
      { url: 'http://backend/api/session/get', body: '{"sessionId":"x"}' },
      { url: 'http://backend/api/session/inFlight', body: '{"sessionId":"x"}' },
    ])
    const failed = new Transport({ baseUrl: 'http://backend', token: 't', fetch: async () => jsonResponse({ error: { code: 'SESSION_NOT_FOUND', message: '没有' } }, 400) })
    await expect(failed.call('session', 'get', {})).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND', message: '没有' })
    const noCode = new Transport({ baseUrl: 'http://backend', token: 't', fetch: async () => jsonResponse('oops', 502) })
    await expect(noCode.call('session', 'get', {})).rejects.toBeInstanceOf(TransportError)
    const down = new Transport({ baseUrl: 'http://backend', token: 't', fetch: async () => { throw new Error('ECONNREFUSED') } })
    await expect(down.call('session', 'get', {})).rejects.toBeInstanceOf(TransportError)
  })
})
