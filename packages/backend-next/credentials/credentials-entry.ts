import type { CredentialCard } from '@onething/contract/credentials'
import { z } from 'zod'

export const credentialEntrySchema = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  kind: z.literal('apiKey'),
  label: z.string().optional(),
  secret: z.string().min(1),
  addedAt: z.number(),
  disabled: z.boolean().optional(),
})

export type CredentialEntry = z.infer<typeof credentialEntrySchema>

export function cardOf(entry: CredentialEntry): CredentialCard {
  return {
    id: entry.id,
    providerId: entry.providerId,
    label: entry.label ?? null,
    last4: entry.secret.length > 4 ? entry.secret.slice(-4) : '',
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
