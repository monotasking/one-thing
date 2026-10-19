import type { ApiKeyCard, CredentialCard, OAuthCard } from '@onething/contract/credentials'
import { z } from 'zod'

export const oauthTokenSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  idToken: z.string().min(1).optional(),
  expiresAt: z.number(),
  scopes: z.array(z.string()),
})

const apiKeyEntrySchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  kind: z.literal('apiKey'),
  label: z.string().optional(),
  secret: z.string().min(1),
  addedAt: z.number(),
  disabled: z.boolean().optional(),
})

const oauthEntrySchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  kind: z.literal('oauth'),
  label: z.string().optional(),
  addedAt: z.number(),
  disabled: z.boolean().optional(),
  account: z.object({ subject: z.string().min(1), email: z.string().optional() }),
  registration: z.record(z.string(), z.string()),
  token: oauthTokenSchema.nullable(),
})

export const credentialEntrySchema = z.discriminatedUnion('kind', [apiKeyEntrySchema, oauthEntrySchema])

export type CredentialEntry = z.infer<typeof credentialEntrySchema>
export type ApiKeyEntry = z.infer<typeof apiKeyEntrySchema>
export type OAuthEntry = z.infer<typeof oauthEntrySchema>

export function cardOf(entry: CredentialEntry): CredentialCard {
  return entry.kind === 'apiKey' ? apiKeyCardOf(entry) : oauthCardOf(entry)
}

export function apiKeyCardOf(entry: ApiKeyEntry): ApiKeyCard {
  return {
    id: entry.id,
    providerId: entry.providerId,
    kind: 'apiKey',
    label: entry.label ?? null,
    last4: entry.secret.length > 4 ? entry.secret.slice(-4) : '',
    addedAt: entry.addedAt,
    disabled: entry.disabled === true,
  }
}

export function oauthCardOf(entry: OAuthEntry): OAuthCard {
  return {
    id: entry.id,
    providerId: entry.providerId,
    kind: 'oauth',
    label: entry.label ?? null,
    account: entry.account.email ?? entry.account.subject,
    expiresAt: entry.token?.expiresAt ?? null,
    needsLogin: entry.token === null,
    addedAt: entry.addedAt,
    disabled: entry.disabled === true,
  }
}

export function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
