import { describe, expect, it, vi } from 'vitest'
import { createDeepSeekWebFetchProvider } from '../capability-deepseek-web-fetch.js'
import type { CapabilityPorts } from '../../../capability-types.js'
import { PageFetchError } from '../../../capability-web-fetch.js'

function ports(fetchImpl: typeof fetch, key = 'KEY'): CapabilityPorts {
  return {
    async credential(_spaceId, credential) {
      return credential.kind === 'provider' && credential.providerId === 'deepseek' ? key : undefined
    },
    fetch: () => fetchImpl,
    publicFetch: (() => Promise.reject(new Error('unused'))) as typeof fetch,
    async requirePublic() {},
  }
}

describe('deepseek web_fetch provider', () => {
  it('POST /v1/tools/fetch，返回 Markdown 与标题', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ title: 'Example article', content: '# Example\n\nBody.' }), { status: 200 }))
    const impl = createDeepSeekWebFetchProvider().create('s1', ports(fetchMock as unknown as typeof fetch))
    await expect(impl.fetchPage({ url: 'https://example.com/a', signal: new AbortController().signal })).resolves.toEqual({ url: 'https://example.com/a', title: 'Example article', markdown: '# Example\n\nBody.' })
  })

  it.each([
    [404, '{"error":{"message":"failed to fetch URL"}}', { problem: 'service-missed' }],
    [504, '', { problem: 'service-error', detail: { reason: '504' } }],
    [402, '{"error":{"message":"Insufficient Balance"}}', { problem: 'service-error', detail: { reason: '402 Insufficient Balance' } }],
    [500, '<html>nope</html>', { problem: 'service-error', detail: { reason: '500 <html>nope</html>' } }],
  ])('HTTP %i 说清是服务没取到还是服务出错', async (status, body, expected) => {
    const impl = createDeepSeekWebFetchProvider().create('s1', ports((async () => new Response(body, { status })) as unknown as typeof fetch))
    await expect(impl.fetchPage({ url: 'https://example.com/a', signal: new AbortController().signal })).rejects.toMatchObject(expected)
  })

  it('网址不是公网的就不发出去', async () => {
    const send = vi.fn()
    const refuses = { ...ports(send as unknown as typeof fetch), requirePublic: () => Promise.reject(new PageFetchError('internal-address', { host: 'wiki.internal' })) }
    await expect(createDeepSeekWebFetchProvider().create('s1', refuses).fetchPage({ url: 'http://wiki.internal/', signal: new AbortController().signal })).rejects.toMatchObject({ problem: 'internal-address' })
    expect(send).not.toHaveBeenCalled()
  })
})
