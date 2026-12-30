import type { ThinkingRung } from '../providers/store'
import type { CatalogModel, ModelSelection, ProviderOption, ProviderPrefs, SessionThinking } from './models-view'

export interface ModelsBackend {
  start: () => Promise<void>
  refresh: () => Promise<void>
  ensureCatalog: (providerId: string) => Promise<void>
  recheckInstalledModels: () => Promise<void>
  ensureVisibleCatalogs: (current: ModelSelection | null) => Promise<void>
  setSessionModel: (sessionId: string, provider: string, model: string) => Promise<void>
  confirmSessionModel: (sessionId: string) => Promise<void>
  rememberDefault: (provider: string, model: string) => Promise<void>
  setThinking: (selection: ModelSelection, rung: ThinkingRung, sessionId: string) => Promise<void>
  reset: () => void
  readonly reads: ModelsReads
}

export interface SessionModelFact {
  provider: string | null
  model: string | null
  thinking?: SessionThinking | null
  takenOver?: { readonly model?: { readonly by: string; readonly picked: string | null }; readonly thinking?: { readonly by: string } }
}

export interface ModelsReads {
  useSpaceOf: (sessionId: string) => string | undefined
  useSessionModel: (sessionId: string) => SessionModelFact | undefined
  useProviderOptions: (spaceId?: string) => readonly ProviderOption[]
  useProviderPrefs: (spaceId?: string) => ProviderPrefs
  useCatalogRecord: (providerIds: readonly string[], spaceId?: string) => Readonly<Record<string, CatalogModel[]>>
  useThinkingSaving: (selection: ModelSelection | null, sessionId: string) => boolean
}
