/**
 * Brave Search 的 `web_search` 实现。
 *
 * 钥匙放在本空间设置里（`braveApiKey`）—— Brave 不是模型服务商，没有凭证池条目。
 * 只走搜索：Brave 不提供抓页，`web_fetch` 由别的 provider 负责。
 */
import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '../../capability-web-search.js'

const SEARCH_URL = 'https://api.search.brave.com/res/v1/web/search'
const CREDENTIAL = { kind: 'setting', key: 'braveApiKey' } as const

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function createBraveWebSearchProvider(): CapabilityProvider<WebSearchProvider> {
  return {
    capabilityId: 'web_search',
    providerId: 'brave',
    priority: 20,
    credential: CREDENTIAL,
    create(spaceId: string, ports: CapabilityPorts): WebSearchProvider {
      return {
        async search(request: WebSearchRequest): Promise<readonly WebSearchResult[]> {
          const apiKey = await ports.credential(spaceId, CREDENTIAL)
          if (!apiKey) throw new Error('Brave Search API key is missing in this space')
          const params = new URLSearchParams({ q: request.query })
          if (request.count !== undefined) params.set('count', String(Math.min(request.count, 20)))
          const response = await ports.fetch('webSearch')(`${SEARCH_URL}?${params.toString()}`, {
            headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
            signal: request.signal,
          })
          if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(`Brave search failed: ${response.status}${body ? ` ${body}` : ''}`)
          }
          const payload = recordOf(await response.json())
          const web = recordOf(payload?.web)
          const raw = Array.isArray(web?.results) ? web.results : []
          return raw.flatMap((item): WebSearchResult[] => {
            const row = recordOf(item)
            const title = stringOf(row?.title)
            const url = stringOf(row?.url)
            if (!title || !url) return []
            const profile = recordOf(row?.profile)
            const metaUrl = recordOf(row?.meta_url)
            return [{
              title,
              url,
              ...(stringOf(row?.description) ? { snippet: stringOf(row?.description) } : {}),
              ...(stringOf(row?.page_age) ? { publishedAt: stringOf(row?.page_age) } : {}),
              ...(stringOf(profile?.name) || stringOf(metaUrl?.netloc)
                ? { siteName: stringOf(profile?.name) ?? stringOf(metaUrl?.netloc) }
                : {}),
              providerData: {
                ...(stringOf(row?.age) ? { age: stringOf(row?.age) } : {}),
                ...(stringOf(row?.language) ? { language: stringOf(row?.language) } : {}),
              },
            }]
          })
        },
      }
    },
  }
}
