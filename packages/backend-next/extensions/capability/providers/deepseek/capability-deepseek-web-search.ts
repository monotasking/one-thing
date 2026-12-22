/**
 * DeepSeek 的 `web_search` 实现 —— 独立 API `/v1/tools/search`。
 * 与请求内的 `deepseek_web_search` 不是一回事：那条只在 `deepseek-flash` 的 chat completion 里跑。
 */
import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '../../capability-web-search.js'

const SEARCH_URL = 'https://api.deepseek.com/v1/tools/search'
const CREDENTIAL = { kind: 'provider', providerId: 'deepseek' } as const

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function createDeepSeekWebSearchProvider(): CapabilityProvider<WebSearchProvider> {
  return {
    capabilityId: 'web_search',
    providerId: 'deepseek',
    priority: 30,
    credential: CREDENTIAL,
    create(spaceId: string, ports: CapabilityPorts): WebSearchProvider {
      return {
        async search(request: WebSearchRequest): Promise<readonly WebSearchResult[]> {
          const apiKey = await ports.credential(spaceId, CREDENTIAL)
          if (!apiKey) throw new Error('DeepSeek credential is missing in this space')
          const response = await ports.fetch('webSearch')(SEARCH_URL, {
            method: 'POST',
            signal: request.signal,
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: request.query,
              ...(request.count !== undefined ? { count: request.count } : {}),
              ...(request.needContent !== undefined ? { need_content: request.needContent } : {}),
            }),
          })
          if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(`DeepSeek search failed: ${response.status}${body ? ` ${body}` : ''}`)
          }
          const payload = recordOf(await response.json())
          const results = Array.isArray(payload?.results) ? payload.results : []
          return results.flatMap((item): WebSearchResult[] => {
            const row = recordOf(item)
            const title = stringOf(row?.title)
            const url = stringOf(row?.url)
            if (!title || !url) return []
            return [{
              title,
              url,
              ...(stringOf(row?.snippet) ? { snippet: stringOf(row?.snippet) } : {}),
              ...(stringOf(row?.date) ? { publishedAt: stringOf(row?.date) } : {}),
              ...(stringOf(row?.site_name) ? { siteName: stringOf(row?.site_name) } : {}),
              providerData: {
                ...(row?.rerank_score !== undefined ? { rerankScore: row.rerank_score } : {}),
                ...(row?.authority !== undefined ? { authority: row.authority } : {}),
                ...(stringOf(row?.summary) ? { summary: stringOf(row?.summary) } : {}),
                ...(stringOf(row?.content) ? { content: stringOf(row?.content) } : {}),
                ...(stringOf(row?.site_icon) ? { siteIcon: stringOf(row?.site_icon) } : {}),
              },
            }]
          })
        },
      }
    },
  }
}
