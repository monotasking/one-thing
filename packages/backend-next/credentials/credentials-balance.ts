import { ContractError } from '@onething/contract/contract-define'
import { balanceItemSchema, usageLimitSchema, type BalanceFailure, type BalanceItem, type CredentialBalance, type UsageLimit } from '@onething/contract/credentials'
import { z } from 'zod'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { parseJsonOrNull } from './credentials-entry.js'
import type { CredentialsPools } from './credentials-pools.js'

export const BALANCE_TIMEOUT_MS = 10_000

export interface BalanceRequest {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
}

export interface BalanceReading {
  readonly available: boolean
  readonly items: readonly BalanceItem[]
  readonly limits?: readonly UsageLimit[]
}

export interface BalanceSource {
  readonly topUpUrl?: string
  request(apiKey: string): BalanceRequest
  read(body: unknown): BalanceReading | null
}

export interface CredentialsBalanceOptions {
  readonly pools: CredentialsPools
  readonly clock: Clock
  readonly log: Logger
  readonly timeoutMs?: number
}

type Answer =
  | { readonly ok: true; readonly reading: z.infer<typeof readingSchema> }
  | { readonly ok: false; readonly failure: BalanceFailure; readonly httpStatus: number | null }

const readingSchema = z.object({ available: z.boolean(), items: z.array(balanceItemSchema), limits: z.array(usageLimitSchema).default([]) })

export class CredentialsBalance {
  private readonly sources = new Map<string, BalanceSource>()

  constructor(private readonly options: CredentialsBalanceOptions) {}

  register(providerId: string, source: BalanceSource, spaceId: string | null = null): () => void {
    const key = sourceKey(spaceId, providerId)
    if (this.sources.has(key)) throw new Error(`服务商 ${providerId} 已经登记了查余额`)
    this.sources.set(key, source)
    return () => {
      if (this.sources.get(key) === source) this.sources.delete(key)
    }
  }

  supports(spaceId: string, providerId: string): boolean {
    return this.sourceFor(spaceId, providerId) !== undefined
  }

  private sourceFor(spaceId: string, providerId: string): BalanceSource | undefined {
    return this.sources.get(sourceKey(spaceId, providerId)) ?? this.sources.get(sourceKey(null, providerId))
  }

  async check(spaceId: string, credentialId: string): Promise<CredentialBalance> {
    const entry = await this.options.pools.of(spaceId).apiKeyEntry(credentialId)
    const source = this.sourceFor(spaceId, entry.providerId)
    if (source === undefined) throw new ContractError('BALANCE_NOT_SUPPORTED', `服务商 ${entry.providerId} 没有登记查余额`)
    const answer = await this.ask(source, entry.secret)
    const facts = { credentialId, providerId: entry.providerId, checkedAt: this.options.clock.now() }
    if (answer.ok) return { state: 'ok', ...facts, available: answer.reading.available, items: answer.reading.items, limits: answer.reading.limits, topUpUrl: source.topUpUrl ?? null }
    this.options.log.warn('balance check failed', { spaceId, providerId: entry.providerId, credentialId, failure: answer.failure, httpStatus: answer.httpStatus })
    return { state: 'failed', ...facts, failure: answer.failure, httpStatus: answer.httpStatus }
  }

  private async ask(source: BalanceSource, apiKey: string): Promise<Answer> {
    const request = source.request(apiKey)
    const signal = AbortSignal.timeout(this.options.timeoutMs ?? BALANCE_TIMEOUT_MS)
    let response: Response
    let text: string
    try {
      response = await fetch(request.url, { method: 'GET', headers: request.headers, signal })
      text = await response.text()
    } catch {
      return { ok: false, failure: signal.aborted ? 'timeout' : 'network', httpStatus: null }
    }
    if (response.status === 401 || response.status === 403) return { ok: false, failure: 'unauthorized', httpStatus: response.status }
    if (!response.ok) return { ok: false, failure: 'http', httpStatus: response.status }
    const reading = readingSchema.safeParse(readOrNull(source, text))
    return reading.success ? { ok: true, reading: reading.data } : { ok: false, failure: 'malformed', httpStatus: response.status }
  }
}

function sourceKey(spaceId: string | null, providerId: string): string {
  return JSON.stringify([spaceId, providerId])
}

function readOrNull(source: BalanceSource, text: string): BalanceReading | null {
  try {
    return source.read(parseJsonOrNull(text))
  } catch {
    return null
  }
}
