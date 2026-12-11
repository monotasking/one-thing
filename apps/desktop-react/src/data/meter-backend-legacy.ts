import { useEffect, useMemo } from 'react'
import type { SessionTokenUsageReadout } from '@shared/ipc/sessions'
import type { GetSessionUsageResponse } from '@shared/ipc/usage'
import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import { createQueryFamily, useQuery } from './kernel'
import { chatPort, type ChatPort } from './chat-port'
import { isLegacyClientRefusedOnNext } from '../platform/connection'
import { meterPort } from './meter-port'
import { whenFirstScreen } from './first-screen'
import { useCurrentModelSelection } from './models-source'
import type { GetUsageSummaryResponse } from '@shared/ipc/usage'
import type { ProviderQuotaPushPayload } from '@shared/contracts/quota'
import { useCurrentSpaceId } from '../workspace/current'
import { EMPTY_VIEW } from './meter-backend'
import type { MeterBackend, MeterReads, MeterView, QuotaFacts } from './meter-backend'


export interface MeterFacts {
  sessionId: string
  tokens: SessionTokenUsageReadout | null
  usage: GetSessionUsageResponse | null
}


function readCount(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

export function contextUsedOf(tokens: SessionTokenUsageReadout | null): number | null {
  if (!tokens) return null
  const size = readCount(tokens.contextSize)
  const last = readCount(tokens.lastInputTokens)
  if (size === null) return last
  if (last === null) return size
  return Math.max(size, last)
}

export function cacheHitPctOf(usage: GetSessionUsageResponse | null): number | null {
  const read = readCount(usage?.usage?.cacheReadTokens)
  const input = readCount(usage?.usage?.inputTokens)
  const total = (read ?? 0) + (input ?? 0)
  if (read === null || total <= 0) return null
  return Math.round((read / total) * 100)
}

function readMoney(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return value
}

export function meterViewOf(facts: MeterFacts | null, windowTokens: number | null): MeterView {
  if (!facts) return EMPTY_VIEW
  const usage = facts.usage
  const view: MeterView = {
    present: facts.tokens !== null || usage !== null,
    contextUsed: contextUsedOf(facts.tokens),
    contextMax: windowTokens !== null && windowTokens > 0 ? windowTokens : null,
    tokensIn: readCount(usage?.usage?.inputTokens),
    tokensOut: readCount(usage?.usage?.outputTokens),
    costUsd: readMoney(usage?.apiCostUSD),
    providerCostUsd: (readMoney(usage?.providerCostUSD) ?? 0) > 0
      ? readMoney(usage?.providerCostUSD)
      : null,
    cacheHitPct: cacheHitPctOf(usage),
  }
  return view
}

const REFRESH_ON = new Set(['run/end', 'session/compacted'])

export function isMeterInvalidation(event: { type?: string; record?: unknown } | null): boolean {
  if (event?.type !== SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT) return false
  const type = (event.record as { type?: string } | null)?.type
  return typeof type === 'string' && REFRESH_ON.has(type)
}


export const meterQuery = createQueryFamily<MeterFacts>('meter.facts', async (ctx) => {
  const port = await meterPort()
  const [usage, tokens] = await Promise.all([
    port.getSessionUsage(ctx.key).catch(() => null),
    port
      .getTokenUsage(ctx.key)
      .then((response) => (response.success ? (response.usage ?? null) : null))
      .catch(() => null),
  ])
  return { sessionId: ctx.key, tokens, usage }
})


export function quotaQueryKey(spaceId: string, providerId: string): string {
  return `${spaceId}\u0000${providerId}`
}

function splitQuotaKey(key: string): { spaceId: string; providerId: string } {
  const at = key.indexOf('\u0000')
  return at < 0 ? { spaceId: '', providerId: key } : { spaceId: key.slice(0, at), providerId: key.slice(at + 1) }
}

export function monthlyProviderCostOf(
  summary: GetUsageSummaryResponse | null,
  providerId: string,
  now: number = Date.now(),
): number | null {
  const buckets = summary?.buckets ?? []
  const bucket = buckets.find((b) => b.startTs <= now && now < b.endTs) ?? buckets[buckets.length - 1]
  if (!bucket) return null
  const entry = bucket.byProvider.find((row) => row.key === providerId)
  const cost = entry?.apiCostUSD ?? 0
  return Number.isFinite(cost) && cost >= 0 ? cost : null
}

export const quotaQuery = createQueryFamily<QuotaFacts>('meter.quota', async (ctx) => {
  const { spaceId, providerId } = splitQuotaKey(ctx.key)
  const port = await meterPort()
  const { quota, credentialId } = await port.getQuota({
    providerId,
    ...(spaceId ? { spaceId } : {}),
    ...(ctx.force ? { force: true } : {}),
  })
  const localMonthUsd = quota.kind === 'unsupported'
    ? await port.getMonthlyUsage().then((summary) => monthlyProviderCostOf(summary, providerId)).catch(() => null)
    : null
  return { providerId, quota, ...(credentialId ? { credentialId } : {}), localMonthUsd }
})

export function applyQuotaPush(push: ProviderQuotaPushPayload): void {
  if (push.quota.kind === 'error' && push.quota.reason === 'rate-limited') return
  for (const key of quotaQuery.keys()) {
    if (splitQuotaKey(key).providerId !== push.providerId) continue
    const query = quotaQuery.get(key)
    const data = query.get().data
    if (!data || (data.credentialId ?? '') !== (push.credentialId ?? '')) continue
    query.patch({ ...data, quota: push.quota })
  }
}


let unsubscribe: (() => void) | undefined
let unsubscribeQuota: (() => void) | undefined

function onEvent(envelope: SessionEventEnvelope): void {
  if (!isMeterInvalidation(envelope.event as { type?: string; record?: unknown })) return
  if (!envelope.sessionId) return
  meterQuery.get(envelope.sessionId).invalidate()
}

async function watch(next: string, isWatching: (sessionId: string) => boolean): Promise<void> {
  let port: ChatPort
  try {
    port = await chatPort()
    await port.ready()
  } catch (error) {
    if (isLegacyClientRefusedOnNext(error)) return
    throw error
  }
  if (!isWatching(next)) return
  if (!unsubscribe) unsubscribe = port.onSessionEvent(onEvent)
  if (!unsubscribeQuota) {
    const quotaPort = await meterPort()
    if (!unsubscribeQuota) unsubscribeQuota = quotaPort.onQuotaPush(applyQuotaPush)
  }
  await whenFirstScreen(next)
  if (!isWatching(next)) return
  await meterQuery.get(next).ensure()
}

function unwatchAll(): void {
  unsubscribe?.()
  unsubscribe = undefined
  unsubscribeQuota?.()
  unsubscribeQuota = undefined
}

async function refetch(sessionId: string): Promise<void> {
  await meterQuery.get(sessionId).refetch()
}

function reset(): void {
  unwatchAll()
  meterQuery.reset()
  quotaQuery.reset()
}


function useView(sessionId: string, windowTokens: number | null): MeterView {
  const facts = useQuery(meterQuery.get(sessionId)).data ?? null
  return useMemo(() => meterViewOf(facts, windowTokens), [facts, windowTokens])
}

export function useQuotaFacts(sessionId: string): { key: string; facts: QuotaFacts | null } {
  const selection = useCurrentModelSelection(sessionId)
  const spaceId = useCurrentSpaceId()
  const key = selection?.provider ? quotaQueryKey(spaceId, selection.provider) : ''
  const facts = useQuery(quotaQuery.get(key)).data ?? null
  useEffect(() => {
    if (!key) return
    let live = true
    void whenFirstScreen(sessionId).then(() => {
      if (live) return quotaQuery.get(key).ensure()
      return undefined
    })
    return () => {
      live = false
    }
  }, [key, sessionId])
  return { key, facts: key ? facts : null }
}

const reads: MeterReads = { useView, useQuotaFacts }

export const legacyMeterBackend: MeterBackend = { watch, unwatchAll, refetch, reset, reads }

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    reset()
  })
}
