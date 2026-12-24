import { PageFetchError } from '../../capability-web-fetch.js'
import { hostOf } from './capability-local-address.js'
import { pageUrl } from './capability-local-public-web.js'

export const PAGE_TIMEOUT_MS = 30_000
export const PAGE_LIMIT_BYTES = 5 * 1024 * 1024
export const PDF_LIMIT_BYTES = 20 * 1024 * 1024
export const REDIRECT_LIMIT = 10

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
const UNKNOWN_HOST_CODES: ReadonlySet<unknown> = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME'])

const REQUEST_HEADERS = {
  Accept: 'text/markdown, text/html;q=0.9, application/xhtml+xml;q=0.9, application/pdf;q=0.8, text/plain;q=0.8, */*;q=0.5',
  'User-Agent': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; onething/1.0)',
}

export interface PageBytes {
  readonly url: string
  readonly mime: string
  readonly charset: string | null
  readonly bytes: Buffer
}

export async function requestPage(send: typeof fetch, address: string, stop: AbortSignal, timeoutMs = PAGE_TIMEOUT_MS): Promise<PageBytes> {
  const start = pageUrl(address)
  const deadline = AbortSignal.timeout(timeoutMs)
  try {
    return await follow(send, start, AbortSignal.any([stop, deadline]))
  } catch (err) {
    if (stop.aborted) throw err
    if (deadline.aborted) throw new PageFetchError('timeout', { seconds: timeoutMs / 1000 })
    throw pageErrorOf(err, hostOf(start))
  }
}

async function follow(send: typeof fetch, start: URL, signal: AbortSignal): Promise<PageBytes> {
  let url = start
  for (let hop = 0; hop <= REDIRECT_LIMIT; hop++) {
    const response = await send(url, { headers: REQUEST_HEADERS, redirect: 'manual', signal })
    const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null
    if (location === null) return readPage(response, url)
    await response.body?.cancel()
    url = pageUrl(location, url)
  }
  throw new PageFetchError('redirect-loop', { limit: REDIRECT_LIMIT })
}

async function readPage(response: Response, url: URL): Promise<PageBytes> {
  if (!response.ok) {
    await response.body?.cancel()
    throw new PageFetchError('http-status', { status: response.status })
  }
  const contentType = response.headers.get('content-type') ?? ''
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  const charset = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType)?.[1] ?? null
  const limit = mime === 'application/pdf' || url.pathname.toLowerCase().endsWith('.pdf') ? PDF_LIMIT_BYTES : PAGE_LIMIT_BYTES
  return { url: url.href, mime, charset, bytes: await readLimited(response, limit) }
}

async function readLimited(response: Response, limit: number): Promise<Buffer> {
  const tooLarge = new PageFetchError('too-large', { limit: limit / 1024 / 1024 })
  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel()
    throw tooLarge
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength
    if (size > limit) throw tooLarge
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function pageErrorOf(err: unknown, host: string): PageFetchError {
  for (let cause = err; cause instanceof Error; cause = cause.cause) {
    if (cause instanceof PageFetchError) return cause
    const code = (cause as NodeJS.ErrnoException).code
    if (UNKNOWN_HOST_CODES.has(code)) return new PageFetchError('unknown-host', { host })
    if (typeof code === 'string') return new PageFetchError('network', { code })
  }
  return new PageFetchError('network', { code: err instanceof Error ? err.message : String(err) })
}
