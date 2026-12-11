import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { REVEAL_MODES, type RevealMode } from '../editing/reveal'

export const TODO_RECENT_LIMIT = 5
export const TODO_VIEW_DOCS_LIMIT = 200

type SectionTable = Readonly<Record<string, readonly string[]>>

function setIn(table: SectionTable, doc: string, section: string, on?: boolean): SectionTable {
  const current = table[doc] ?? []
  const has = current.includes(section)
  const want = on ?? !has
  if (want === has && doc in table) return table
  const next = want ? (has ? current : [...current, section]) : current.filter(key => key !== section)
  const rest = Object.fromEntries(Object.entries(table).filter(([key]) => key !== doc))
  const entries = next.length ? [...Object.entries(rest), [doc, next] as const] : Object.entries(rest)
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - TODO_VIEW_DOCS_LIMIT)))
}

function renameDoc(table: SectionTable, from: string, to: string | null): SectionTable {
  if (!(from in table)) return table
  return Object.fromEntries(Object.entries(table).flatMap(([key, value]) => (key === from ? (to ? [[to, value]] : []) : [[key, value]])))
}

function sectionTableOf(raw: unknown): SectionTable {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const entries = Object.entries(raw as Record<string, unknown>)
    .map(([key, value]) => [key, Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []] as const)
    .filter(([, value]) => value.length > 0)
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - TODO_VIEW_DOCS_LIMIT)))
}

export function todoNoteViewKey(id: string): string {
  return `note:${id}`
}

interface TodoPreferences {
  revealMode: RevealMode
  activeNoteId: string | null
  recent: string[]
  showDone: boolean
  doneOpen: SectionTable
  folded: SectionTable
  setShowDone: (showDone: boolean) => void
  toggleDoneOpen: (doc: string, section: string) => void
  toggleFolded: (doc: string, section: string) => void
  setDoneOpen: (doc: string, section: string, open: boolean) => void
  setFolded: (doc: string, section: string, folded: boolean) => void
  setRevealMode: (mode: RevealMode) => void
  setActiveNoteId: (id: string | null) => void
  replaceNoteId: (from: string, to: string | null) => void
}

export const useTodoPreferences = create<TodoPreferences>()(
  persist(
    set => ({
      revealMode: 'element',
      activeNoteId: null,
      recent: [],
      showDone: false,
      doneOpen: {},
      folded: {},
      setRevealMode: revealMode => set({ revealMode }),
      setShowDone: showDone => set({ showDone }),
      toggleDoneOpen: (doc, section) => set(st => ({ doneOpen: setIn(st.doneOpen, doc, section) })),
      toggleFolded: (doc, section) => set(st => ({ folded: setIn(st.folded, doc, section) })),
      setDoneOpen: (doc, section, open) => set(st => ({ doneOpen: setIn(st.doneOpen, doc, section, open) })),
      setFolded: (doc, section, folded) => set(st => ({ folded: setIn(st.folded, doc, section, folded) })),
      setActiveNoteId: activeNoteId => set(st => ({
        activeNoteId,
        recent: activeNoteId ? [activeNoteId, ...st.recent.filter(id => id !== activeNoteId)].slice(0, TODO_RECENT_LIMIT) : st.recent,
      })),
      replaceNoteId: (from, to) => set(st => ({
        activeNoteId: st.activeNoteId === from ? to : st.activeNoteId,
        recent: st.recent.flatMap(id => (id === from ? (to ? [to] : []) : [id])),
        doneOpen: renameDoc(st.doneOpen, todoNoteViewKey(from), to ? todoNoteViewKey(to) : null),
        folded: renameDoc(st.folded, todoNoteViewKey(from), to ? todoNoteViewKey(to) : null),
      })),
    }),
    {
      name: 'onething.todo',
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => {
        const raw = persisted as { revealMode?: unknown; activeNoteId?: unknown; recent?: unknown; showDone?: unknown; doneOpen?: unknown; folded?: unknown } | undefined
        return {
          ...current,
          revealMode: REVEAL_MODES.includes(raw?.revealMode as RevealMode) ? (raw?.revealMode as RevealMode) : 'element',
          activeNoteId: typeof raw?.activeNoteId === 'string' ? raw.activeNoteId : null,
          recent: Array.isArray(raw?.recent) ? raw.recent.filter((id): id is string => typeof id === 'string').slice(0, TODO_RECENT_LIMIT) : [],
          showDone: raw?.showDone === true,
          doneOpen: sectionTableOf(raw?.doneOpen),
          folded: sectionTableOf(raw?.folded),
        }
      },
      partialize: s => ({ revealMode: s.revealMode, activeNoteId: s.activeNoteId, recent: s.recent, showDone: s.showDone, doneOpen: s.doneOpen, folded: s.folded }),
    },
  ),
)
