import { describe, expect, it, vi } from 'vitest'
import { createDeepSeekWebFetchProvider } from '../capability-deepseek-web-fetch.js'
import type { CapabilityPorts } from '../../../capability-types.js'

function ports(fetchImpl: typeof fetch, key = 'KEY'): CapabilityPorts {
  return {
    async credential(_spaceId, credential) {
      return credential.kind === 'provider' && credential.providerId === 'deepseek' ? key : undefined
    },
    fetch: () => fetchImpl,
  }
}

describe('deepseek web_fetch provider', () => {
  it('POST /v1/tools/fetch，返回 Markdown 与标题', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ title: 'Example article', content: '# Example\n\nBody.' }), { status: 200 }))
    const impl = createDeepSeekWebFetchProvider().create('s1', ports(fetchMock as unknown as typeof fetch))
    await expect(impl.fetchPage({ url: 'https://example.com/a', signal: new AbortController().signal })).resolves.toEqual({ url: 'https://example.com/a', title: 'Example article', markdown: '# Example\n\nBody.' })
  })

  it('HTTP 错误带 status', async () => {
    const impl = createDeepSeekWebFetchProvider().create('s1', ports((async () => new Response('nope', { status: 404 })) as unknown as typeof fetch))
    await expect(impl.fetchPage({ url: 'https://example.com/a', signal: new AbortController().signal })).rejects.toThrow(/404 nope/)
  })
})
