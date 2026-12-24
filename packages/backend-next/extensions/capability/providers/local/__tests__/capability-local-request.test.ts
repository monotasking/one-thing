import { describe, expect, it, vi } from 'vitest'
import { createPublicWeb } from '../capability-local-public-web.js'
import { PAGE_LIMIT_BYTES, REDIRECT_LIMIT, requestPage } from '../capability-local-request.js'

const never = new AbortController().signal

function moved(location: string): Response {
  return new Response(null, { status: 302, headers: { location } })
}

function guarded(answer: (url: string) => Response | Promise<Response>): { readonly send: typeof fetch; readonly asked: string[] } {
  const asked: string[] = []
  const proxied = (async (target: string | URL | Request) => { asked.push(String(target)); return answer(String(target)) }) as typeof fetch
  const web = createPublicWeb({ throughProxy: () => true, proxied, lookupAll: () => Promise.resolve([{ address: '1.1.1.1', family: 4 }]) })
  return { send: web.fetch, asked }
}

const hanging = ((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true })
})) as typeof fetch

describe('requestPage', () => {
  it('跟着跳转走,相对地址按当前页算,结果记最后的网址', async () => {
    const { send, asked } = guarded((url) => (url.endsWith('/a') ? moved('../b?x=1') : new Response('hi', { headers: { 'content-type': 'Text/Plain; charset="GBK"' } })))
    await expect(requestPage(send, 'https://example.com/d/a', never)).resolves.toMatchObject({ url: 'https://example.com/b?x=1', mime: 'text/plain', charset: 'GBK' })
    expect(asked).toEqual(['https://example.com/d/a', 'https://example.com/b?x=1'])
  })

  it.each(['http://127.0.0.1/admin', 'http://169.254.169.254/latest/meta-data', 'http://localhost:8787/', '//[::1]/'])('跳转到 %s 时停住,不发那一次', async (location) => {
    const { send, asked } = guarded(() => moved(location))
    await expect(requestPage(send, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'internal-address', worthTryingElsewhere: false })
    expect(asked).toHaveLength(1)
  })

  it('跳到别的协议算网址不能用', async () => {
    await expect(requestPage(guarded(() => moved('file:///etc/passwd')).send, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'bad-url' })
  })

  it('跳个没完时停住', async () => {
    const { send, asked } = guarded(() => moved('/again'))
    await expect(requestPage(send, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'redirect-loop' })
    expect(asked).toHaveLength(REDIRECT_LIMIT + 1)
  })

  it.each([[403, true], [429, true], [503, true], [404, false], [410, false]])('HTTP %i:值得换一家 = %s', async (status, worthTryingElsewhere) => {
    await expect(requestPage(guarded(() => new Response('x', { status })).send, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'http-status', detail: { status }, worthTryingElsewhere })
  })

  it('没报长度的大内容读到上限就停', async () => {
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(1024 * 1024)) } })
    await expect(requestPage(guarded(() => new Response(endless, { headers: { 'content-type': 'text/html' } })).send, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'too-large' })
    expect(sent).toBeLessThan(PAGE_LIMIT_BYTES / 1024 / 1024 + 4)
  })

  it('报了长度的大内容一个字节都不读', async () => {
    const { send } = guarded(() => new Response('x', { headers: { 'content-type': 'text/html', 'content-length': String(PAGE_LIMIT_BYTES + 1) } }))
    await expect(requestPage(send, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'too-large' })
  })

  it('超时说超时,用户点停止原样抛出', async () => {
    await expect(requestPage(hanging, 'https://example.com/', never, 20)).rejects.toMatchObject({ problem: 'timeout' })
    const stop = new AbortController()
    const asked = vi.fn(hanging)
    const settled = expect(requestPage(asked as typeof fetch, 'https://example.com/', stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => { expect(asked).toHaveBeenCalled() })
    stop.abort()
    await settled
  })

  it('连接错误留下错误码', async () => {
    const refused = (() => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) }))) as typeof fetch
    await expect(requestPage(refused, 'https://example.com/', never)).rejects.toMatchObject({ problem: 'network', detail: { code: 'ECONNRESET' }, worthTryingElsewhere: true })
  })
})
