import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { MessageKey } from '../i18n'
import {
  foldFlatIntoDefaultSpace,
  spreadSpace,
  stashSpace,
  type PerSpaceSpec,
  type PerSpaceState,
} from '../workspace/per-space'
import { DEFAULT_SPACE_ID } from '../workspace/types'

export type SessionOpenMode = 'preview' | 'newTab' | 'replace'

export const SESSION_OPEN_MODES: readonly SessionOpenMode[] = ['replace', 'newTab', 'preview']

export const FACTORY_SESSION_OPEN_MODE: SessionOpenMode = 'replace'

export const SESSION_OPEN_MODE_LABELS: Record<SessionOpenMode, MessageKey> = {
  replace: 'sessions.openMode.replace',
  newTab: 'sessions.openMode.newTab',
  preview: 'sessions.openMode.preview',
}

interface SessionOpenModeStore extends PerSpaceState<SessionOpenModeFurniture> {
  mode: SessionOpenMode
  setMode: (mode: SessionOpenMode) => void
}

interface SessionOpenModeFurniture {
  mode: SessionOpenMode
}

export const SESSION_OPEN_MODE_PER_SPACE: PerSpaceSpec<
  SessionOpenModeStore,
  SessionOpenModeFurniture
> = {
  pick: (s) => ({ mode: s.mode }),
  factory: () => ({ mode: FACTORY_SESSION_OPEN_MODE }),
}

function clampMode(value: unknown): SessionOpenMode {
  return typeof value === 'string' && (SESSION_OPEN_MODES as readonly string[]).includes(value)
    ? (value as SessionOpenMode)
    : FACTORY_SESSION_OPEN_MODE
}

export const useSessionOpenMode = create<SessionOpenModeStore>()(
  persist(
    (set) => ({
      mode: FACTORY_SESSION_OPEN_MODE,
      byWorkspace: {},
      setMode: (mode) => set({ mode }),
    }),
    {
      name: 'onething.sessions.openMode',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      migrate: (persisted, version) => {
        if (version >= 1 || !persisted || typeof persisted !== 'object') return persisted
        return foldFlatIntoDefaultSpace<SessionOpenModeFurniture>(
          persisted as Record<string, unknown>,
          ['mode'],
          DEFAULT_SPACE_ID,
        )
      },
      merge: (persisted, current) => {
        const saved = ((persisted as Partial<SessionOpenModeStore> | undefined)?.byWorkspace
          ?? {}) as Record<string, SessionOpenModeFurniture>
        const byWorkspace: Record<string, SessionOpenModeFurniture> = {}
        for (const [spaceId, furniture] of Object.entries(saved)) {
          byWorkspace[spaceId] = { mode: clampMode(furniture?.mode) }
        }
        return { ...current, byWorkspace, ...spreadSpace(byWorkspace, SESSION_OPEN_MODE_PER_SPACE) }
      },
      partialize: (s) => ({
        byWorkspace: stashSpace(s, s.byWorkspace, SESSION_OPEN_MODE_PER_SPACE),
      }),
    },
  ),
)
