import { createMutation, createQuery, type Mutation } from './kernel'
import { searchSettingsPort } from './search-settings-port'
import { searchStatusQuery } from './search-catalog-source'
import { notify } from '../services/notify'
import { t } from '../i18n'
import { DEFAULT_SEMANTIC_MODEL_ID, type AppSettings } from '@shared/ipc/settings'
import type { SearchStatusResponse, SearchStorageResponse } from '@shared/ipc/search'


export interface SemanticSearchView {
  enabled: boolean
  modelId: string
}

export function toSemanticSearchView(settings: Pick<AppSettings, 'search'>): SemanticSearchView {
  return {
    enabled: settings.search?.semantic?.enabled === true,
    modelId: settings.search?.semantic?.modelId || DEFAULT_SEMANTIC_MODEL_ID,
  }
}

export const semanticSearchQuery = createQuery<SemanticSearchView>(
  'search.semanticSettings',
  async () => {
    const port = await searchSettingsPort()
    await port.ready()
    const response = await port.readSettings()
    if (!response.success || !response.settings) {
      throw new Error(response.error || 'settings.getSettings 未成功')
    }
    return toSemanticSearchView(response.settings)
  },
)

export const searchStorageQuery = createQuery<SearchStorageResponse>(
  'search.storage',
  async () => {
    const port = await searchSettingsPort()
    await port.ready()
    return await port.storage()
  },
)

export type SearchStoragePhase = 'loading' | 'ready' | 'error'

export function storagePhaseOf(
  data: SearchStorageResponse | undefined,
  error: string | undefined,
): SearchStoragePhase {
  if (error !== undefined) return 'error'
  return data === undefined ? 'loading' : 'ready'
}

export function shouldRemeasureStorage(
  previous: SearchStatusResponse['vector'],
  next: SearchStatusResponse['vector'],
): boolean {
  return previous !== undefined && previous !== next && next === 'ready'
}

export type SemanticPhase =
  | 'unknown'
  | 'unsupported'
  | 'needsModel'
  | 'disabled'
  | 'starting'
  | 'embedding'
  | 'ready'
  | 'failed'

export type SemanticModelPhase = 'unknown' | 'absent' | 'downloading' | 'ready' | 'failed'

export function semanticModelPhaseOf(status: SearchStatusResponse | undefined): SemanticModelPhase {
  return status?.model?.state ?? 'unknown'
}

export function semanticPhaseOf(
  view: SemanticSearchView | undefined,
  status: SearchStatusResponse | undefined,
): SemanticPhase {
  if (view === undefined || status === undefined) return 'unknown'
  if (status.vectorExtension === 'missing') return 'unsupported'
  const modelPhase = semanticModelPhaseOf(status)
  if (modelPhase !== 'ready' && modelPhase !== 'unknown') return 'needsModel'
  if (!view.enabled) return 'disabled'
  switch (status.vector) {
    case 'embedding':
      return 'embedding'
    case 'ready':
      return 'ready'
    case 'off':
      return hasVectorFailure(status) ? 'failed' : 'starting'
    default:
      return 'starting'
  }
}

function hasVectorFailure(status: SearchStatusResponse): boolean {
  return status.vectorError !== undefined && status.vectorError.length > 0
}

export function semanticStatusPollMs(
  phase: SemanticPhase,
  model: SemanticModelPhase,
): number | undefined {
  if (model === 'downloading') return 1000
  if (model === 'unknown') return 5000
  if (phase === 'disabled' || phase === 'unsupported' || phase === 'needsModel') return undefined
  return 5000
}

export const setSemanticSearchEnabledMutation: Mutation<boolean, void> = createMutation<boolean, void>(
  'search.setSemanticEnabled',
  {
    optimistic: (enabled) => {
      const undoSettings = semanticSearchQuery.patch((prev) =>
        prev ? { ...prev, enabled } : prev,
      )
      const undoStatus = searchStatusQuery.patch((prev) =>
        prev === undefined ? prev : withoutVectorState(prev),
      )
      return () => {
        undoStatus()
        undoSettings()
      }
    },
    run: async (enabled) => {
      const port = await searchSettingsPort()
      const current = await port.readSettings()
      if (!current.success || !current.settings) {
        throw new Error(current.error || 'settings.getSettings 未成功')
      }
      const view = toSemanticSearchView(current.settings)
      const response = await port.saveSettings({
        ...current.settings,
        search: { ...current.settings.search, semantic: { enabled, modelId: view.modelId } },
      })
      if (!response.success) throw new Error(response.error || 'settings.saveSettings 未成功')
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.search',
        title: t('search.semanticSaveFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: () => {
      semanticSearchQuery.invalidate()
      searchStatusQuery.invalidate()
      searchStorageQuery.invalidate()
    },
  },
)

function withoutVectorState(status: SearchStatusResponse): SearchStatusResponse {
  const {
    vector: _vector,
    vectorError: _vectorError,
    vectorErrorKind: _vectorErrorKind,
    ...rest
  } = status
  return rest
}


function modelMutation(
  name: string,
  want: SemanticModelPhase,
  call: (port: Awaited<ReturnType<typeof searchSettingsPort>>) => Promise<{
    success: boolean
    error?: string
    model?: NonNullable<SearchStatusResponse['model']>
  }>,
): Mutation<void, void> {
  return createMutation<void, void>(name, {
    optimistic: () => searchStatusQuery.patch((prev) => (prev === undefined
      ? prev
      : { ...prev, ...patchModelState(prev, want) })),
    run: async () => {
      const port = await searchSettingsPort()
      const response = await call(port)
      if (response.model !== undefined) {
        const model = response.model
        searchStatusQuery.patch((prev) => (prev === undefined ? prev : { ...prev, model }))
      }
      if (!response.success) throw new Error(response.error || `${name} 未成功`)
    },
    settle: () => {
      searchStatusQuery.invalidate()
      searchStorageQuery.invalidate()
    },
  })
}

function patchModelState(
  status: SearchStatusResponse,
  state: SemanticModelPhase,
): Pick<SearchStatusResponse, 'model'> {
  const model = status.model
  if (model === undefined || state === 'unknown') return {}
  return { model: { id: model.id, state, ...(state === 'ready' ? { loadedBytes: model.loadedBytes, totalBytes: model.totalBytes } : {}) } }
}

export const downloadSemanticModelMutation = modelMutation(
  'search.downloadSemanticModel',
  'downloading',
  (port) => port.downloadModel(),
)

export const cancelSemanticModelMutation = modelMutation(
  'search.cancelSemanticModel',
  'absent',
  (port) => port.cancelModelDownload(),
)

export const removeSemanticModelMutation = modelMutation(
  'search.removeSemanticModel',
  'absent',
  (port) => port.removeModel(),
)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    semanticSearchQuery.reset()
    searchStorageQuery.reset()
    setSemanticSearchEnabledMutation.reset()
    downloadSemanticModelMutation.reset()
    cancelSemanticModelMutation.reset()
    removeSemanticModelMutation.reset()
  })
}
