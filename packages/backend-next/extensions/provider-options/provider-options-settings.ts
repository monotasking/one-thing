import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'

export const PROVIDER_OPTIONS_SETTINGS_VERSION = 1

const providerChoiceSchema = z.object({
  enabled: z.boolean().optional(),
  listed: z.boolean().optional(),
  baseUrl: z.string().min(1).optional(),
  models: z.array(z.string().min(1)).optional(),
  defaultModel: z.string().min(1).optional(),
})

export const providerOptionsSettingsSchema = z.object({
  providers: z.record(z.string().min(1), providerChoiceSchema).default({}),
})

export type ProviderChoice = z.infer<typeof providerChoiceSchema>

export interface ProviderOptionsSettings extends Record<string, unknown> {
  readonly providers: Readonly<Record<string, ProviderChoice>>
}

export function checkedBaseUrl(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? ''
  if (trimmed.length === 0) return null
  const url = URL.parse(trimmed)
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname.length === 0) {
    throw new ContractError('BASE_URL_INVALID', `服务地址要是 http 或 https 网址:${trimmed}`)
  }
  return trimmed.replace(/\/+$/, '')
}

export function storedBaseUrl(raw: string | undefined): string | null {
  try {
    return checkedBaseUrl(raw ?? null)
  } catch {
    return null
  }
}

export function choiceOf(settings: ProviderOptionsSettings, providerId: string): ProviderChoice {
  return Object.hasOwn(settings.providers, providerId) ? settings.providers[providerId] ?? {} : {}
}

export function withChoice(settings: ProviderOptionsSettings, providerId: string, choice: ProviderChoice): Record<string, ProviderChoice> {
  const others = Object.fromEntries(Object.entries(settings.providers).filter(([id]) => id !== providerId))
  return Object.keys(choice).length === 0 ? others : { ...others, [providerId]: choice }
}
