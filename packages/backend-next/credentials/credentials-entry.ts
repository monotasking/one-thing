import { CREDENTIAL_FAULTS, type ApiKeyCard, type CredentialCard, type OAuthCard, type SecretCard } from '@onething/contract/credentials'
import { z } from 'zod'

const entryFailureSchema = z.object({ fault: z.enum(CREDENTIAL_FAULTS), at: z.number() })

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
  failure: entryFailureSchema.optional(),
})

const oauthEntrySchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  kind: z.literal('oauth'),
  label: z.string().optional(),
  addedAt: z.number(),
  disabled: z.boolean().optional(),
  failure: entryFailureSchema.optional(),
  account: z.object({ subject: z.string().min(1), email: z.string().optional() }),
  registration: z.record(z.string(), z.string()),
  token: oauthTokenSchema.nullable(),
})

const secretEntrySchema = z.object({
  id: z.string().min(1),
  kind: z.literal('secret'),
  owner: z.templateLiteral(['ext:', z.string()]),
  name: z.string().min(1),
  secret: z.string(),
  addedAt: z.number(),
})

export const credentialEntrySchema = z.discriminatedUnion('kind', [apiKeyEntrySchema, oauthEntrySchema, secretEntrySchema])

export type CredentialEntry = z.infer<typeof credentialEntrySchema>
export type ApiKeyEntry = z.infer<typeof apiKeyEntrySchema>
export type OAuthEntry = z.infer<typeof oauthEntrySchema>
export type SecretEntry = z.infer<typeof secretEntrySchema>
export type ProviderEntry = ApiKeyEntry | OAuthEntry
export type EntryFailure = z.infer<typeof entryFailureSchema>

export function withoutFailure<T extends ProviderEntry>(entry: T): T {
  if (entry.failure === undefined) return entry
  const { failure: _cleared, ...rest } = entry
  return rest as T
}

export function cardOf(entry: CredentialEntry): CredentialCard {
  if (entry.kind === 'secret') return secretCardOf(entry)
  return entry.kind === 'apiKey' ? apiKeyCardOf(entry) : oauthCardOf(entry)
}

export function secretCardOf(entry: SecretEntry): SecretCard {
  return { id: entry.id, kind: 'secret', owner: entry.owner, name: entry.name, addedAt: entry.addedAt }
}

export function providerIdsOf(entries: readonly CredentialEntry[]): string[] {
  return entries.flatMap((entry) => (entry.kind === 'secret' ? [] : [entry.providerId]))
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
