import type { Attachment } from './types'


export interface ComposerDraft {
  html: string
  attachments: readonly Attachment[]
  attOpen: boolean
}

const DRAFTS = new Map<string, ComposerDraft>()

let handover: { readonly from: string; readonly to: string } | null = null

const LIVE = new Map<string, string>()

export const EMPTY_DRAFT: ComposerDraft = { html: '', attachments: [], attOpen: false }

function isEmpty(draft: ComposerDraft): boolean {
  return draft.html.trim().length === 0 && draft.attachments.length === 0
}

const STORAGE_KEY = 'onething.composer-drafts'
const STORAGE_VERSION = 1

interface PersistedTable {
  v: number
  drafts: Record<string, string>
}

function storage(): Storage | null {
  try {
    const s = (globalThis as { sessionStorage?: Storage }).sessionStorage
    return s && typeof s.getItem === 'function' && typeof s.setItem === 'function' ? s : null
  } catch {
    return null
  }
}

function persist(): void {
  const s = storage()
  if (!s) return
  const drafts: Record<string, string> = {}
  for (const id of new Set([...DRAFTS.keys(), ...LIVE.keys()])) {
    const html = LIVE.get(id) ?? DRAFTS.get(id)?.html ?? ''
    if (html.trim().length === 0) continue
    drafts[id] = html
  }
  try {
    if (Object.keys(drafts).length === 0) s.removeItem(STORAGE_KEY)
    else s.setItem(STORAGE_KEY, JSON.stringify({ v: STORAGE_VERSION, drafts } satisfies PersistedTable))
  } catch {
  }
}

function hydrate(): void {
  const s = storage()
  if (!s) return
  let raw: string | null = null
  try {
    raw = s.getItem(STORAGE_KEY)
  } catch {
    return
  }
  if (!raw) return
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return
  }
  const table = parsed as Partial<PersistedTable> | null
  if (!table || typeof table !== 'object') return
  if (table.v !== STORAGE_VERSION || typeof table.drafts !== 'object' || table.drafts === null) return
  for (const [id, html] of Object.entries(table.drafts)) {
    if (typeof html !== 'string' || html.trim().length === 0) continue
    DRAFTS.set(id, { html, attachments: [], attOpen: false })
  }
}

export function saveComposerDraft(sessionId: string, draft: ComposerDraft): void {
  const to = handover?.from === sessionId ? handover.to : null
  if (to !== null) {
    handover = null
    DRAFTS.delete(sessionId)
    LIVE.delete(sessionId)
  }
  const target = to ?? sessionId
  if (isEmpty(draft)) {
    dropComposerDraft(target)
    return
  }
  DRAFTS.set(target, draft)
  LIVE.set(target, draft.html)
  persist()
}

export function handOverComposerDraft(from: string, to: string): void {
  if (from === to) return
  handover = { from, to }
  const live = LIVE.get(from)
  if (live !== undefined) {
    LIVE.set(to, live)
    LIVE.delete(from)
  }
  const draft = DRAFTS.get(from)
  if (draft !== undefined) {
    DRAFTS.set(to, draft)
    DRAFTS.delete(from)
  }
  persist()
}

export function saveComposerDraftText(sessionId: string, html: string): void {
  const target = handover?.from === sessionId ? handover.to : sessionId
  if (LIVE.get(target) === html) return
  LIVE.set(target, html)
  persist()
}

export function readComposerDraft(sessionId: string): ComposerDraft {
  return DRAFTS.get(sessionId) ?? EMPTY_DRAFT
}

export function hasComposerDraft(sessionId: string): boolean {
  const draft = DRAFTS.get(sessionId)
  if (draft !== undefined && !isEmpty(draft)) return true
  const live = LIVE.get(sessionId)
  return live !== undefined && live.trim().length > 0
}

export function dropComposerDraft(sessionId: string): void {
  const gone = DRAFTS.get(sessionId)
  DRAFTS.delete(sessionId)
  LIVE.delete(sessionId)
  persist()
  if (!gone) return
  revoke?.(gone.attachments)
}

let revoke: ((atts: readonly Attachment[]) => void) | undefined
export function configureDraftRevoke(fn: (atts: readonly Attachment[]) => void): void {
  revoke = fn
}

export function resetComposerDrafts(): void {
  handover = null
  for (const [id, gone] of DRAFTS) {
    DRAFTS.delete(id)
    revoke?.(gone.attachments)
  }
  LIVE.clear()
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
  }
}

export function composerDraftKeys(): readonly string[] {
  return [...DRAFTS.keys()]
}

hydrate()

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    handover = null
    for (const id of [...DRAFTS.keys()]) {
      const gone = DRAFTS.get(id)
      DRAFTS.delete(id)
      if (gone) revoke?.(gone.attachments)
    }
    LIVE.clear()
  })
}
