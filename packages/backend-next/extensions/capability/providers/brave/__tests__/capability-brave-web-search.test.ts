import { describe, expect, it, vi } from 'vitest'
import { createBraveWebSearchProvider } from '../capability-brave-web-search.js'
import type { CapabilityPorts } from '../../../capability-types.js'

function ports(fetchImpl: typeof fetch, key = 'BRAVE'): CapabilityPorts {
  return {
    async credential(_spaceId, credential) {
      return credential.kind === 'setting' && credential.key === 'braveApiKey' ? key : undefined
    },
    fetch: () => fetchImpl,
    publicFetch: (() => Promise.reject(new Error('unused'))) as typeof fetch,
    async requirePublic() {},
  }
}

describe('brave web_search provider', () => {
  it('GET Brave 搜索接口，带订阅令牌，映射结果', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      web: { results: [{
        title: 'Electron docs', url: 'https://electronjs.org/docs', description: 'docs',
        page_age: '2026-01-01T00:00:00Z', age: '2 days ago', language: 'en',
        profile: { name: 'Electron' },
      }] },
    }), { status: 200 }))
    const impl = createBraveWebSearchProvider().create('s1', ports(fetchMock as unknown as typeof fetch))
    const results = await impl.search({ query: 'electron memory', count: 30, signal: new AbortController().signal })
    expect(results[0]).toMatchObject({ title: 'Electron docs', url: 'https://electronjs.org/docs', snippet: 'docs', siteName: 'Electron' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('q=electron+memory')
    expect(url).toContain('count=20')
    expect((init.headers as Record<string, string>)['X-Subscription-Token']).toBe('BRAVE')
  })

  it('缺配置的 key 时不发请求', async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch
    const impl = createBraveWebSearchProvider().create('s1', ports(fetchMock, ''))
    await expect(impl.search({ query: 'x', signal: new AbortController().signal })).rejects.toThrow(/Brave Search API key is missing/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('HTTP 错误带 status', async () => {
    const impl = createBraveWebSearchProvider().create('s1', ports((async () => new Response('rate limited', { status: 429 })) as unknown as typeof fetch))
    await expect(impl.search({ query: 'x', signal: new AbortController().signal })).rejects.toThrow(/429 rate limited/)
  })
})
