import type { CredentialCard, CredentialFailure, CredentialFault } from '@onething/contract/credentials'
import { cardOf, type CredentialEntry, type EntryFailure, type ProviderEntry } from './credentials-entry.js'

export const CREDENTIAL_RETRY_AFTER_MS: Readonly<Record<CredentialFault, number | null>> = {
  invalid: null,
  forbidden: null,
  quota: 60 * 60_000,
  'rate-limited': 60_000,
}

const HEALTHY = 0
const COOLING = 1
const SIDELINED = 2

export function retryAtOf(failure: EntryFailure): number | null {
  const wait = CREDENTIAL_RETRY_AFTER_MS[failure.fault]
  return wait === null ? null : failure.at + wait
}

export function usableFor(entries: readonly CredentialEntry[], providerId: string): ProviderEntry[] {
  return entries.filter((entry): entry is ProviderEntry => entry.kind !== 'secret' && entry.providerId === providerId && entry.disabled !== true && (entry.kind === 'apiKey' || entry.token !== null))
}

export function rankedFor(entries: readonly CredentialEntry[], providerId: string, now: number): ProviderEntry[] {
  const standing = (entry: ProviderEntry): { tier: number; retryAt: number } => {
    if (entry.failure === undefined) return { tier: HEALTHY, retryAt: 0 }
    const retryAt = retryAtOf(entry.failure)
    if (retryAt === null) return { tier: SIDELINED, retryAt: 0 }
    return retryAt <= now ? { tier: HEALTHY, retryAt: 0 } : { tier: COOLING, retryAt }
  }
  return usableFor(entries, providerId)
    .map((entry, order) => ({ entry, order, ...standing(entry) }))
    .sort((a, b) => a.tier - b.tier || a.retryAt - b.retryAt || a.order - b.order)
    .map((ranked) => ranked.entry)
}

export function cardsIn(entries: readonly CredentialEntry[], now: number): CredentialCard[] {
  const firstChoice = new Map<string, string>()
  for (const entry of entries) {
    if (entry.kind === 'secret' || firstChoice.has(entry.providerId)) continue
    const first = rankedFor(entries, entry.providerId, now)[0]
    if (first !== undefined) firstChoice.set(entry.providerId, first.id)
  }
  return entries.map((entry) => {
    const card = cardOf(entry)
    if (entry.kind === 'secret' || card.kind === 'secret') return card
    const failure = entry.failure === undefined ? {} : { failure: failureCardOf(entry.failure) }
    return { ...card, inUse: firstChoice.get(entry.providerId) === entry.id, ...failure }
  })
}

export function cardIn(entries: readonly CredentialEntry[], id: string, now: number): CredentialCard {
  const card = cardsIn(entries, now).find((one) => one.id === id)
  if (card === undefined) throw new Error(`池子里没有这条凭证:${id}`)
  return card
}

function failureCardOf(failure: EntryFailure): CredentialFailure {
  return { fault: failure.fault, at: failure.at, retryAt: retryAtOf(failure) }
}
