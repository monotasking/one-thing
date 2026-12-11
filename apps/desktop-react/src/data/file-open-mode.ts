import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { MessageKey } from '../i18n'
import type { RegionId } from '../workbench/regions'
import {
  foldFlatIntoDefaultSpace,
  spreadSpace,
  stashSpace,
  type PerSpaceSpec,
  type PerSpaceState,
} from '../workspace/per-space'
import { DEFAULT_SPACE_ID } from '../workspace/types'

export type FileOpenMode =
  | 'panel'
  | 'stage'
  | 'edge-bottom'
  | 'edge-left'
  | 'edge-right'
  | 'float'

export const FILE_OPEN_MODES: readonly FileOpenMode[] = [
  'panel',
  'stage',
  'edge-bottom',
  'edge-left',
  'edge-right',
  'float',
]


export const NEW_FLOAT_REGION = 'float:new' as const satisfies RegionId

export function regionOfFileOpenMode(mode: FileOpenMode): RegionId | 'panel' {
  switch (mode) {
    case 'panel':
      return 'panel'
    case 'stage':
      return 'center'
    case 'float':
      return NEW_FLOAT_REGION
    case 'edge-bottom':
      return 'edge:bottom'
    case 'edge-left':
      return 'edge:left'
    case 'edge-right':
      return 'edge:right'
  }
}

export const FILE_OPEN_MODE_LABELS: Record<FileOpenMode, MessageKey> = {
  panel: 'files.openIn.panel',
  stage: 'files.openIn.stage',
  'edge-bottom': 'files.openIn.edgeBottom',
  'edge-left': 'files.openIn.edgeLeft',
  'edge-right': 'files.openIn.edgeRight',
  float: 'files.openIn.float',
}

interface FileOpenModeStore extends PerSpaceState<OpenModeFurniture> {
  mode: FileOpenMode
  setMode: (mode: FileOpenMode) => void
}

interface OpenModeFurniture {
  mode: FileOpenMode
}

export const FACTORY_FILE_OPEN_MODE: FileOpenMode = 'stage'

export const OPEN_MODE_PER_SPACE: PerSpaceSpec<FileOpenModeStore, OpenModeFurniture> = {
  pick: (s) => ({ mode: s.mode }),
  factory: () => ({ mode: FACTORY_FILE_OPEN_MODE }),
}

function clampMode(value: unknown): FileOpenMode {
  if (value === 'edge-top') return 'edge-bottom'
  return typeof value === 'string' && (FILE_OPEN_MODES as readonly string[]).includes(value)
    ? (value as FileOpenMode)
    : FACTORY_FILE_OPEN_MODE
}

export const useFileOpenMode = create<FileOpenModeStore>()(
  persist(
    (set) => ({
      mode: FACTORY_FILE_OPEN_MODE,
      byWorkspace: {},
      setMode: (mode) => set({ mode }),
    }),
    {
      name: 'onething.files.openMode',
      version: 2,
      storage: createJSONStorage(() => localStorage),
      migrate: (persisted, version) => {
        if (version >= 2 || !persisted || typeof persisted !== 'object') return persisted
        return foldFlatIntoDefaultSpace<OpenModeFurniture>(
          persisted as Record<string, unknown>,
          ['mode'],
          DEFAULT_SPACE_ID,
        )
      },
      merge: (persisted, current) => {
        const saved = ((persisted as Partial<FileOpenModeStore> | undefined)?.byWorkspace
          ?? {}) as Record<string, OpenModeFurniture>
        const byWorkspace: Record<string, OpenModeFurniture> = {}
        for (const [spaceId, furniture] of Object.entries(saved)) {
          byWorkspace[spaceId] = { mode: clampMode(furniture?.mode) }
        }
        return { ...current, byWorkspace, ...spreadSpace(byWorkspace, OPEN_MODE_PER_SPACE) }
      },
      partialize: (s) => ({ byWorkspace: stashSpace(s, s.byWorkspace, OPEN_MODE_PER_SPACE) }),
    },
  ),
)

