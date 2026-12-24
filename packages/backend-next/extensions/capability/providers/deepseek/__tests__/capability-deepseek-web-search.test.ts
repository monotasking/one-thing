import { describe, expect, it, vi } from 'vitest'
import { createDeepSeekWebSearchProvider } from '../capability-deepseek-web-search.js'
import type { CapabilityPorts } from '../../../capability-types.js'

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

describe('deepseek web_search provider', () => {
  it('POST /v1/tools/search，带 Bearer，映射规范字段与 providerData', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      results: [{
        title: 'DeepSeek V4', url: 'https://example.com/v4', snippet: 'snippet', summary: 'summary',
        content: 'content', site_name: 'Example', site_icon: 'https://example.com/i.png',
        date: '2026-06-01T00:00:00+00:00', authority: 3, rerank_score: 2.4,
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const impl = createDeepSeekWebSearchProvider().create('s1', ports(fetchMock as unknown as typeof fetch))
    const results = await impl.search({ query: 'DeepSeek V4', count: 5, needContent: true, signal: new AbortController().signal })
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ title: 'DeepSeek V4', url: 'https://example.com/v4', snippet: 'snippet', siteName: 'Example' })
    expect(results[0].providerData).toMatchObject({ authority: 3, rerankScore: 2.4, summary: 'summary' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/v1/tools/search')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer KEY')
    expect(JSON.parse(String(init.body))).toEqual({ query: 'DeepSeek V4', count: 5, need_content: true })
  })

  it('缺凭证时直接报错，不发请求', async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch
    const impl = createDeepSeekWebSearchProvider().create('s1', ports(fetchMock, ''))
    await expect(impl.search({ query: 'x', signal: new AbortController().signal })).rejects.toThrow(/credential is missing/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('HTTP 错误带 status 与 body', async () => {
    const impl = createDeepSeekWebSearchProvider().create('s1', ports((async () => new Response('bad request', { status: 400 })) as unknown as typeof fetch))
    await expect(impl.search({ query: 'x', signal: new AbortController().signal })).rejects.toThrow(/400 bad request/)
  })
})
