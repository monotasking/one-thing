import type { MiddlewareHandler } from 'hono'
import { cors } from 'hono/cors'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const FILE_PAGE_ORIGIN = 'null'

export function loopbackCors(): MiddlewareHandler {
  return cors({ origin: loopbackOriginOf, allowHeaders: ['authorization', 'content-type'], allowMethods: ['GET', 'POST', 'OPTIONS'] })
}

function loopbackOriginOf(origin: string): string | null {
  if (origin === FILE_PAGE_ORIGIN) return origin
  if (!URL.canParse(origin)) return null
  const url = new URL(origin)
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && url.origin === origin ? origin : null
}
