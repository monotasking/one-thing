import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import { PageFetchError, type FetchedPage, type WebFetchProvider, type WebFetchRequest } from '../../capability-web-fetch.js'

const FETCH_URL = 'https://api.deepseek.com/v1/tools/fetch'
const CREDENTIAL = { kind: 'provider', providerId: 'deepseek' } as const
const REASON_LIMIT_CHARS = 200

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
          await ports.requirePublic(request.url)
          const apiKey = await ports.credential(spaceId, CREDENTIAL)
          if (!apiKey) throw new PageFetchError('service-error', { reason: 'DeepSeek credential is missing in this space' })
          const response = await askDeepSeek(ports.fetch('webFetch'), apiKey, request)
          if (response.status === 404) throw new PageFetchError('service-missed')
          if (!response.ok) throw new PageFetchError('service-error', { reason: `${response.status} ${reasonOf(await response.text().catch(() => ''))}`.trim() })
          const payload = recordOf(await response.json().catch(() => undefined))
          const markdown = typeof payload?.content === 'string' ? payload.content : ''
          if (markdown.trim() === '') throw new PageFetchError('no-text')
          return { url: request.url, ...(typeof payload?.title === 'string' && payload.title ? { title: payload.title } : {}), markdown }
        },
      }
    },
  }
}

async function askDeepSeek(send: typeof fetch, apiKey: string, { url, signal }: WebFetchRequest): Promise<Response> {
  try {
    return await send(FETCH_URL, {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
  } catch (err) {
    if (signal.aborted) throw err
    throw new PageFetchError('service-error', { reason: err instanceof Error ? err.message : String(err) })
  }
}

function reasonOf(body: string): string {
  try {
    const message = recordOf(recordOf(JSON.parse(body))?.error)?.message
    if (typeof message === 'string') return message.slice(0, REASON_LIMIT_CHARS)
  } catch {
    return body.slice(0, REASON_LIMIT_CHARS)
  }
  return body.slice(0, REASON_LIMIT_CHARS)
}
