import { useMemo } from 'react'
import { create } from 'zustand'
import type { ThinkingRung } from '../providers/store'
import { createMutation } from './kernel'
import type { Mutation } from './kernel'
import { chooseBackend } from './backends'
import type { ModelsBackend, SessionModelFact } from './models-backend'
import { legacyModelsBackend } from './models-backend-legacy'
import { NextModelsBackend } from './next/models-next'
import { notify } from '../services/notify'
import { t } from '../i18n'
import {
  contextWindowOf,
  NO_THINKING,
  readingsOf,
  resolveModelSelection,
  thinkingStateOf,
  UNKNOWN_MODEL_READINGS,
  withThinkingConfigured,
} from './models-view'
import type {
  CatalogModel,
  ModelSelection,
  ProviderOption,
  ProviderPrefs,
  ThinkingState,
} from './models-view'


export type {
  CatalogModel,
  ModelOption,
  ModelSelection,
  ProviderGroup,
  ProviderModelPrefs,
  ProviderOption,
  ProviderPrefs,
  ThinkingState,
} from './models-view'
export {
  buildProviderGroups,
  contextWindowOf,
  defaultSelectionOf,
  EMPTY_PREFS,
  modelIdsOf,
  readingsOf,
  resolveModelSelection,
  thinkingStateOf,
  UNKNOWN_MODEL_READINGS,
} from './models-view'
export type { ProviderPrefsFacts } from './models-backend-legacy'
export {
  catalogKindOf,
  contextLengthOf,
  customProviderOptionsOf,
  mergeProviderOptions,
  prefsQuery,
  providersQuery,
  toCatalogModels,
  toProviderOption,
  toProviderPrefs,
} from './models-backend-legacy'

const legacyModels = (): ModelsBackend => legacyModelsBackend
const nextModels = (): ModelsBackend => new NextModelsBackend()
function modelsBackend(): ModelsBackend {
  return chooseBackend({ legacy: legacyModels, next: nextModels })
}


export async function ensureCatalog(providerId: string): Promise<void> {
  if (!providerId) return
  await modelsBackend().ensureCatalog(providerId)
}

export async function recheckInstalledModels(): Promise<void> {
  await modelsBackend().recheckInstalledModels()
}

export async function ensureVisibleCatalogs(current: ModelSelection | null): Promise<void> {
  await modelsBackend().ensureVisibleCatalogs(current)
}


export function selectKey(sessionId: string): string {
  return `select:${sessionId}`
}

export type ModelWrite =
  | { kind: 'select'; sessionId: string; provider: string; model: string }
  | { kind: 'apply'; sessionId: string; provider: string; model: string }

let reconcile: Promise<void> | undefined

function dropOptimistic(sessionId: string): void {
  useModelsSource.setState((prev) => {
    if (!(sessionId in prev.optimistic)) return prev
    const next = { ...prev.optimistic }
    delete next[sessionId]
    return { optimistic: next }
  })
}

export const modelMutation: Mutation<ModelWrite, void> = createMutation<ModelWrite, void>(
  'models.select',
  {
    key: (input) => selectKey(input.sessionId),

    optimistic: (input) => {
      if (input.kind !== 'select') return
      const before = useModelsSource.getState().optimistic
      const card: ModelSelection = { provider: input.provider, model: input.model }
      useModelsSource.setState({ optimistic: { ...before, [input.sessionId]: card } })
      return () => {
        useModelsSource.setState((prev) => {
          const next = { ...prev.optimistic }
          if (input.sessionId in before) next[input.sessionId] = before[input.sessionId]
          else delete next[input.sessionId]
          return { optimistic: next }
        })
      }
    },

    run: async (input) => {
      await modelsBackend().setSessionModel(input.sessionId, input.provider, input.model)
    },

    settle: (_result, input) => {
      if (input.kind !== 'select') return
      reconcile = (async () => {
        await modelsBackend().confirmSessionModel(input.sessionId)
        dropOptimistic(input.sessionId)
      })()
    },

    onError: (error) => {
      notify({
        level: 'warn',
        source: 'model.switch',
        title: t('model.switchFailed'),
        body: error.message,
        detail: error.message,
      })
    },
  },
)


export interface ModelsSourceState {
  pending: ModelSelection | null
  optimistic: Record<string, ModelSelection>

  start: () => Promise<void>
  refresh: () => Promise<void>
  selectModel: (sessionId: string | null, provider: string, model: string) => Promise<void>
  applyPendingModel: (sessionId: string) => Promise<void>
  rememberDefault: (provider: string, model: string) => Promise<void>
  setThinking: (selection: ModelSelection, rung: ThinkingRung, sessionId?: string) => Promise<void>
  reset: () => void
}

export const useModelsSource = create<ModelsSourceState>()((set, get) => ({
  pending: null,
  optimistic: {},

  start: async () => {
    await modelsBackend().start()
  },

  refresh: async () => {
    await modelsBackend().refresh()
  },

  selectModel: async (sessionId, provider, model) => {
    if (!provider || !model) return
    if (!sessionId) {
      set({ pending: { provider, model } })
      return
    }
    if (modelMutation.isPending(selectKey(sessionId))) return
    await modelMutation.run({ kind: 'select', sessionId, provider, model })
    await reconcile
  },

  applyPendingModel: async (sessionId) => {
    const selection = get().pending
    if (!sessionId || !selection) return
    set({ pending: null })
    await modelMutation.run({
      kind: 'apply',
      sessionId,
      provider: selection.provider,
      model: selection.model,
    })
  },

  rememberDefault: async (provider, model) => {
    await modelsBackend().rememberDefault(provider, model)
  },

  setThinking: async (selection, rung, sessionId = '') => {
    await modelsBackend().setThinking(selection, rung, sessionId)
  },

  reset: () => {
    reconcile = undefined
    modelsBackend().reset()
    modelMutation.reset()
    set({ pending: null, optimistic: {} })
  },
}))

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useModelsSource.getState().reset()
  })
}


export function useProviderPrefs(sessionId = ''): ProviderPrefs {
  const reads = modelsBackend().reads
  return reads.useProviderPrefs(reads.useSpaceOf(sessionId))
}

export function useProviderOptions(sessionId = ''): readonly ProviderOption[] {
  const reads = modelsBackend().reads
  return reads.useProviderOptions(reads.useSpaceOf(sessionId))
}

export function useCatalogRecord(
  providerIds: readonly string[],
  sessionId = '',
): Readonly<Record<string, CatalogModel[]>> {
  const reads = modelsBackend().reads
  return reads.useCatalogRecord(providerIds, reads.useSpaceOf(sessionId))
}

export function useModelWindow(selection: ModelSelection | null): number | null {
  const providerId = selection?.provider ?? ''
  const ids = useMemo(() => (providerId ? [providerId] : []), [providerId])
  const catalog = modelsBackend().reads.useCatalogRecord(ids, selection?.spaceId)
  return useMemo(() => contextWindowOf(catalog, selection), [catalog, selection])
}

export function useModelReadings(selection: ModelSelection | null): Omit<CatalogModel, 'id'> {
  const providerId = selection?.provider ?? ''
  const ids = useMemo(() => (providerId ? [providerId] : []), [providerId])
  const catalog = modelsBackend().reads.useCatalogRecord(ids, selection?.spaceId)
  return useMemo(() => {
    if (!selection?.provider || !selection.model) return UNKNOWN_MODEL_READINGS
    return readingsOf(catalog[selection.provider]?.find((m) => m.id === selection.model))
  }, [catalog, selection])
}

export function useThinkingState(selection: ModelSelection | null): ThinkingState {
  const readings = useModelReadings(selection)
  const prefs = modelsBackend().reads.useProviderPrefs(selection?.spaceId)
  return useMemo(() => {
    if (!selection?.model) return NO_THINKING
    const config = prefs.configs[selection.provider]
    const inUse = config && selection.thinking ? withThinkingConfigured(config, selection.model, selection.thinking) : config
    return thinkingStateOf(readings, inUse, selection.model)
  }, [readings, prefs, selection])
}

export function useThinkingSaving(selection: ModelSelection | null, sessionId = ''): boolean {
  return modelsBackend().reads.useThinkingSaving(selection, sessionId)
}

export function useTakenOverModel(sessionId: string): SessionModelFact['takenOver'] {
  return modelsBackend().reads.useSessionModel(sessionId)?.takenOver
}

export function useCurrentModelSelection(sessionId: string): ModelSelection | null {
  const reads = modelsBackend().reads
  const spaceId = reads.useSpaceOf(sessionId)
  const session = reads.useSessionModel(sessionId)
  const optimistic = useModelsSource((st) => st.optimistic)
  const pending = useModelsSource((st) => st.pending)
  const prefs = reads.useProviderPrefs(spaceId)
  return useMemo(() => {
    const selection = resolveModelSelection(optimistic, sessionId || null, session, pending, prefs)
    if (!selection) return selection
    const ofSession = session?.model === selection.model && session.provider === selection.provider
    return {
      ...selection,
      ...(spaceId === undefined ? {} : { spaceId }),
      ...(ofSession && session.thinking ? { thinking: session.thinking } : {}),
    }
  }, [optimistic, sessionId, session, pending, prefs, spaceId])
}
