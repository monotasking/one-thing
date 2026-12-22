/** DeepSeek 的 `web_fetch` 实现 —— 独立 API `/v1/tools/fetch`，返回页面 Markdown。 */
import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import type { FetchedPage, WebFetchProvider, WebFetchRequest } from '../../capability-web-fetch.js'

const FETCH_URL = 'https://api.deepseek.com/v1/tools/fetch'
const CREDENTIAL = { kind: 'provider', providerId: 'deepseek' } as const

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function createDeepSeekWebFetchProvider(): CapabilityProvider<WebFetchProvider> {
  return {
    capabilityId: 'web_fetch',
    providerId: 'deepseek',
    priority: 30,
    credential: CREDENTIAL,
    create(spaceId: string, ports: CapabilityPorts): WebFetchProvider {
      return {
        async fetchPage(request: WebFetchRequest): Promise<FetchedPage> {
          const apiKey = await ports.credential(spaceId, CREDENTIAL)
          if (!apiKey) throw new Error('DeepSeek credential is missing in this space')
          const response = await ports.fetch('webFetch')(FETCH_URL, {
            method: 'POST',
            signal: request.signal,
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: request.url }),
          })
          if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(`DeepSeek fetch failed: ${response.status}${body ? ` ${body}` : ''}`)
          }
          const payload = recordOf(await response.json())
          const content = typeof payload?.content === 'string' ? payload.content : ''
          return {
            url: request.url,
            ...(typeof payload?.title === 'string' && payload.title ? { title: payload.title } : {}),
            markdown: content,
          }
        },
      }
    },
  }
}
