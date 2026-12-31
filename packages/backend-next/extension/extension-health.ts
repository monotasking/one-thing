import { z } from 'zod'
import type { Stage } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'

export type ExtensionTier = 'builtin' | 'user' | 'dev'

export type ExtensionSurface = `transform:${Stage}` | `observe:${Stage}` | `answer:${Stage}` | 'http'

const HEALTH_STRIKES = 3
const HEALTH_SHORT_MS = 60_000

export type ExtensionHealthState = 'ok' | 'degraded' | 'disabled'

export interface SurfaceHealth {
  readonly surface: ExtensionSurface
  readonly failures: number
  readonly openUntil: number | null
}

export interface ExtensionHealthRow {
  readonly state: ExtensionHealthState
  readonly surfaces: readonly SurfaceHealth[]
  readonly reason: string | null
}

export type HealthAdmission = 'run' | 'shorted' | 'disabled'

export interface HealthChange {
  readonly change: 'shorted' | 'recovered' | 'disabled' | 'enabled'
  readonly surface: ExtensionSurface | null
  readonly until: number | null
  readonly reason: string | null
}

const USER_TRIGGERED_SURFACES: ReadonlySet<ExtensionSurface> = new Set([
  'http', 'transform:toolCall.before', 'observe:toolCall.before', 'transform:toolCall.after', 'observe:toolCall.after',
])

function strikesDisableExtension(tier: ExtensionTier, surface: ExtensionSurface): boolean {
  return tier !== 'builtin' && !USER_TRIGGERED_SURFACES.has(surface)
}

interface SurfaceAccount {
  failures: number
  openUntil: number | null
}

interface ExtensionAccount {
  readonly surfaces: Map<ExtensionSurface, SurfaceAccount>
  reason: string | null
  disabled: boolean
}

export class ExtensionHealth {
  private readonly accounts = new Map<string, ExtensionAccount>()

  constructor(private readonly clock: Clock) {}

  admit(id: string, surface: ExtensionSurface): HealthAdmission {
    const account = this.accounts.get(id)
    if (account?.disabled) return 'disabled'
    const openUntil = account?.surfaces.get(surface)?.openUntil ?? null
    return openUntil !== null && this.clock.now() < openUntil ? 'shorted' : 'run'
  }

  succeeded(id: string, surface: ExtensionSurface): HealthChange | null {
    const surfaces = this.accounts.get(id)?.surfaces
    const entry = surfaces?.get(surface)
    if (surfaces === undefined || entry === undefined) return null
    surfaces.delete(surface)
    return entry.openUntil === null ? null : { change: 'recovered', surface, until: null, reason: null }
  }

  failed(id: string, tier: ExtensionTier, surface: ExtensionSurface, err: unknown): HealthChange | null {
    const account = this.accountOf(id)
    if (account.disabled) return null
    const entry = account.surfaces.get(surface) ?? { failures: 0, openUntil: null }
    account.surfaces.set(surface, entry)
    entry.failures += 1
    const now = this.clock.now()
    const halfOpen = entry.openUntil !== null && now >= entry.openUntil
    if (entry.openUntil !== null && !halfOpen) return null
    if (!halfOpen && entry.failures < HEALTH_STRIKES) return null
    const reason = `${surface} 连续失败 ${entry.failures} 次,最后一次:${err instanceof Error ? err.message : String(err)}`
    account.reason = reason
    if (strikesDisableExtension(tier, surface)) {
      account.disabled = true
      return { change: 'disabled', surface, until: null, reason }
    }
    entry.openUntil = now + HEALTH_SHORT_MS
    return { change: 'shorted', surface, until: entry.openUntil, reason }
  }

  markDisabled(id: string, reason: string): void {
    const account = this.accountOf(id)
    account.disabled = true
    account.reason = reason
  }

  isDisabled(id: string): boolean {
    return this.accounts.get(id)?.disabled === true
  }

  clear(id: string): void {
    this.accounts.delete(id)
  }

  row(id: string): ExtensionHealthRow {
    const account = this.accounts.get(id)
    if (account === undefined) return { state: 'ok', surfaces: [], reason: null }
    const surfaces = [...account.surfaces].map(([surface, entry]) => ({ surface, failures: entry.failures, openUntil: entry.openUntil }))
    const state: ExtensionHealthState = account.disabled ? 'disabled' : surfaces.some((s) => s.openUntil !== null) ? 'degraded' : 'ok'
    return { state, surfaces, reason: state === 'ok' ? null : account.reason }
  }

  private accountOf(id: string): ExtensionAccount {
    const existing = this.accounts.get(id)
    if (existing !== undefined) return existing
    const account: ExtensionAccount = { surfaces: new Map(), reason: null, disabled: false }
    this.accounts.set(id, account)
    return account
  }
}

const healthBookSchema = z.object({
  version: z.literal(1),
  disabled: z.record(z.string(), z.object({ reason: z.string(), at: z.number() })),
})

export type HealthBook = z.infer<typeof healthBookSchema>

export type DisabledRecord = HealthBook['disabled'][string]

export function parseHealthBook(raw: unknown): Map<string, DisabledRecord> | null {
  if (raw === null) return new Map()
  const parsed = healthBookSchema.safeParse(raw)
  return parsed.success ? new Map(Object.entries(parsed.data.disabled)) : null
}
