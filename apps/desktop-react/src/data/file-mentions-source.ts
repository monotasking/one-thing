import { create } from 'zustand'
import type { FileEntryType, FileSearchEntry, FilesListResponse } from '@shared/ipc/files'
import type { MessageKey } from '../i18n'
import { chooseBackend } from './backends'
import type { FileMentionsBackend } from './file-mentions-backend'
import { LegacyFileMentionsBackend } from './file-mentions-backend-legacy'
import { NextFileMentionsBackend } from './next/file-mentions-next'


export const FILE_MENTION_LIMIT = 50

export const FILE_MENTION_DEBOUNCE_MS = 120

export interface FileMention {
  path: string
  label: string
  type: FileEntryType
  ranges?: readonly { readonly start: number; readonly end: number }[]
  root?: string
}


function cwdPrefix(cwd: string): string {
  return cwd.endsWith('/') ? cwd : `${cwd}/`
}

function ownedByCwd(path: string, cwd: string): boolean {
  const prefix = cwdPrefix(cwd)
  return path === prefix.slice(0, -1) || path.startsWith(prefix)
}

export function relativeLabel(path: string, cwd: string | null): string {
  if (!cwd) return path
  const prefix = cwdPrefix(cwd)
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

export function toFileMentions(
  response: FilesListResponse,
  cwd: string | null,
  roots?: readonly PickRootLike[],
): FileMention[] {
  const entries: FileSearchEntry[] =
    response.entries ?? (response.files ?? []).map((path) => ({ path, type: 'file' as const }))
  if (roots && roots.length > 0) {
    const secondary = new Set(roots.filter((root) => !root.primary).map((root) => root.path))
    const out: FileMention[] = []
    for (const entry of entries) {
      const root = entry.root ?? roots.find((candidate) => ownedByCwd(entry.path, candidate.path))?.path
      if (!root) continue
      out.push({
        path: entry.path,
        label: relativeLabel(entry.path, root),
        type: entry.type,
        ...(secondary.has(root) ? { root } : {}),
      })
    }
    return out
  }
  const inScope = cwd ? entries.filter((entry) => ownedByCwd(entry.path, cwd)) : entries
  return inScope.map((entry) => ({
    path: entry.path,
    label: relativeLabel(entry.path, cwd),
    type: entry.type,
  }))
}

export interface PickRootLike {
  path: string
  primary: boolean
}


export type FileMentionsStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface FileMentionsSourceState {
  status: FileMentionsStatus
  query: string
  mentions: FileMention[]
  ranked: boolean
  note?: MessageKey
  error?: string

  search(query: string, cwd: string | null, sessionId: string, roots?: readonly PickRootLike[]): Promise<void>
  clear(): void
  reset(): void
}

const EMPTY = {
  status: 'idle' as FileMentionsStatus,
  query: '',
  mentions: [] as FileMention[],
  ranked: false,
  note: undefined as MessageKey | undefined,
  error: undefined as string | undefined,
}

const legacyMentions = (): FileMentionsBackend => new LegacyFileMentionsBackend()
const nextMentions = (): FileMentionsBackend => new NextFileMentionsBackend()

function mentionsBackend(): FileMentionsBackend {
  return chooseBackend({ legacy: legacyMentions, next: nextMentions })
}

export function mentionsWaitForComposition(): boolean {
  return mentionsBackend().waitsForComposition
}

export const useFileMentionsSource = create<FileMentionsSourceState>()((set) => {
  let token = 0

  return {
    ...EMPTY,

    search: async (query, cwd, sessionId, roots) => {
      const q = query.trim()
      const mine = ++token
      set({ status: 'loading' })
      let answer: Awaited<ReturnType<FileMentionsBackend['search']>>
      try {
        answer = await mentionsBackend().search(q, cwd, sessionId, roots)
      } catch (error) {
        if (token !== mine) return
        set({ status: 'error', error: error instanceof Error ? error.message || undefined : String(error) })
        return
      }
      if (token !== mine) return
      if (answer.kind === 'note') {
        set({ status: 'ready', mentions: [], ranked: true, note: answer.note, query: q, error: undefined })
        return
      }
      set({ status: 'ready', mentions: answer.mentions, ranked: answer.ranked, note: undefined, query: q, error: undefined })
    },

    clear: () => {
      token += 1
      const now = useFileMentionsSource.getState()
      if (now.status === 'idle' && now.mentions.length === 0 && !now.query) return
      set({ ...EMPTY })
    },

    reset: () => {
      token += 1
      set({ ...EMPTY })
    },
  }
})
