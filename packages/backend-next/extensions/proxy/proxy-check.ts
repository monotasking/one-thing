import { CONNECTIVITY_CHECK_TIMEOUT_MS, type ConnectivityCheck, type ConnectivityFailure, type ProxyRoute } from '@onething/contract/proxy'
import type { ExtensionApi } from '@onething/backend-next/extension'

type Clock = ExtensionApi['clock']

export const CONNECTIVITY_URL = 'https://www.gstatic.com/generate_204'

export const CONNECTIVITY_URL_ENV = 'ONETHING_NEXT_CONNECTIVITY_URL'

const PROXY_AUTH_REQUIRED = 407

const CAUSE_DEPTH = 6

const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'])

const PROXY_REFUSED = /Proxy (?:response|Authentication Required) \((\d{3})\)/

const URL_CREDENTIALS = /\/\/[^/@\s]*@/g

export interface ConnectivityProbe {
  readonly url: string
  readonly route: ProxyRoute
  readonly throughProxy: boolean
  readonly clock: Clock
  readonly timeoutMs?: number
}

export interface ConnectivityFailureFacts {
  readonly failure: ConnectivityFailure
  readonly status: number | null
  readonly detail: string | null
}

interface ErrorFacts {
  readonly code: string | null
  readonly message: string
}

export function connectivityUrlFrom(override: string | undefined, log: ExtensionApi['log']): string {
  if (override === undefined || override.length === 0) return CONNECTIVITY_URL
  if (isHttpUrl(override)) return override
  log.warn('connectivity url override is not an http(s) url, ignored', { env: CONNECTIVITY_URL_ENV })
  return CONNECTIVITY_URL
}

export async function checkConnectivity(probe: ConnectivityProbe): Promise<ConnectivityCheck> {
  const startedAt = probe.clock.now()
  const elapsed = (): number => probe.clock.now() - startedAt
  const controller = new AbortController()
  const expired = { value: false }
  const cancel = probe.clock.setTimeout(() => {
    expired.value = true
    controller.abort()
  }, probe.timeoutMs ?? CONNECTIVITY_CHECK_TIMEOUT_MS)
  try {
    const response = await fetch(probe.url, { method: 'GET', redirect: 'manual', signal: controller.signal })
    await response.body?.cancel()
    if (response.status >= 200 && response.status < 300) return { ok: true, route: probe.route, status: response.status, ms: elapsed() }
    const failure: ConnectivityFailure = response.status === PROXY_AUTH_REQUIRED && probe.throughProxy ? 'proxy_rejected' : 'http'
    return { ok: false, route: probe.route, failure, status: response.status, detail: null, ms: elapsed() }
  } catch (err) {
    const facts: ConnectivityFailureFacts = expired.value ? { failure: 'timeout', status: null, detail: null } : connectivityFailureOf(err, probe.throughProxy)
    return { ok: false, route: probe.route, ...facts, ms: elapsed() }
  } finally {
    cancel()
  }
}

export function connectivityFailureOf(err: unknown, throughProxy: boolean): ConnectivityFailureFacts {
  const chain = errorChainOf(err)
  const refused = chain.map((facts) => PROXY_REFUSED.exec(facts.message)).find((match) => match !== null)
  if (refused !== undefined && refused !== null) return { failure: 'proxy_rejected', status: Number(refused[1]), detail: `HTTP ${refused[1]}` }
  const code = chain.map((facts) => facts.code).find((value): value is string => value !== null) ?? null
  if (code !== null && code.startsWith('UND_ERR_SOCKS5')) return { failure: 'proxy_rejected', status: null, detail: code }
  if (code !== null && CONNECTION_CODES.has(code)) return { failure: throughProxy ? 'proxy_unreachable' : 'unreachable', status: null, detail: code }
  const innermost = chain.at(-1)?.message ?? ''
  return { failure: 'failed', status: null, detail: code ?? (innermost.length > 0 ? innermost.replace(URL_CREDENTIALS, '//') : null) }
}

function errorChainOf(err: unknown): ErrorFacts[] {
  const chain: ErrorFacts[] = []
  let current: unknown = err
  for (let depth = 0; depth < CAUSE_DEPTH && typeof current === 'object' && current !== null; depth++) {
    const record = current as { readonly code?: unknown; readonly message?: unknown; readonly cause?: unknown }
    chain.push({ code: typeof record.code === 'string' ? record.code : null, message: typeof record.message === 'string' ? record.message : '' })
    current = record.cause
  }
  return chain
}

function isHttpUrl(text: string): boolean {
  try {
    const protocol = new URL(text).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}
