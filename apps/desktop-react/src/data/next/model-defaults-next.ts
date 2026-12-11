import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'


export interface NewSessionModel {
  readonly providerId: string
  readonly modelId: string
}

interface NewSessionModelsState {
  readonly bySpace: Readonly<Record<string, NewSessionModel>>
  remember: (spaceId: string, choice: NewSessionModel) => void
  forget: (spaceId: string) => void
}

function choiceOf(raw: unknown): NewSessionModel | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { providerId, modelId } = raw as { providerId?: unknown; modelId?: unknown }
  return typeof providerId === 'string' && providerId && typeof modelId === 'string' && modelId ? { providerId, modelId } : undefined
}

export function normalizeNewSessionModels(raw: unknown): Record<string, NewSessionModel> {
  const out: Record<string, NewSessionModel> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [spaceId, value] of Object.entries(raw as Record<string, unknown>)) {
    const choice = choiceOf(value)
    if (spaceId && choice) out[spaceId] = choice
  }
  return out
}

export const useNewSessionModels = create<NewSessionModelsState>()(
  persist(
    (set) => ({
      bySpace: {},
      remember: (spaceId, choice) =>
        set((state) => {
          const before = state.bySpace[spaceId]
          if (before && before.providerId === choice.providerId && before.modelId === choice.modelId) return state
          return { bySpace: { ...state.bySpace, [spaceId]: { providerId: choice.providerId, modelId: choice.modelId } } }
        }),
      forget: (spaceId) =>
        set((state) => {
          if (!(spaceId in state.bySpace)) return state
          const next = { ...state.bySpace }
          delete next[spaceId]
          return { bySpace: next }
        }),
    }),
    {
      name: 'onething.next.new-session-model',
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => ({ ...current, bySpace: normalizeNewSessionModels((persisted as { bySpace?: unknown } | undefined)?.bySpace) }),
      partialize: (state) => ({ bySpace: state.bySpace }),
    },
  ),
)

export function newSessionModelOf(spaceId: string): NewSessionModel | undefined {
  return useNewSessionModels.getState().bySpace[spaceId]
}

export function useNewSessionModel(spaceId: string): NewSessionModel | undefined {
  return useNewSessionModels((state) => state.bySpace[spaceId])
}
