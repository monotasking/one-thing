import { numberedTimeline, type NumberedEntry } from '@onething/contract/session-branch'
import type { FoldedSession } from '@onething/contract/session-fold'
import type { HandleOpened } from '@onething/contract/session-records'
import { entryLines, formatLocalTime } from '@onething/contract/session-turns'
import { readPage, type HandleAccess, type HandleRow, type HandleSource, type HandleSources } from '@onething/backend-next/handle'

export const CONVERSATION_HANDLE = '0'
export const CONVERSATION_KIND = 'conversation'
export const CONVERSATION_DEFAULT_LIMIT = 20

export interface SessionHandleDeps {
  readonly fold: () => FoldedSession
  readonly branchId: string
  readonly sources: HandleSources
  readonly reserve: () => number
  readonly append: (record: HandleOpened) => Promise<void>
}

export function lastHandleName(fold: FoldedSession): number {
  return Object.values(fold.handles).reduce((last, handle) => Math.max(last, handle.name), 0)
}

export function handleReserver(fold: () => FoldedSession): () => number {
  const reserved = { last: 0 }
  return () => {
    reserved.last = Math.max(reserved.last, lastHandleName(fold())) + 1
    return reserved.last
  }
}

export function sessionHandles(deps: SessionHandleDeps): HandleAccess {
  return {
    open: async (draft) => {
      const name = deps.reserve()
      const { source, label, file, from, note } = draft(name)
      await deps.append({ type: 'handle/opened', data: { name, source, label, file, from: from ?? null, note: note ?? null } })
      return name
    },
    read: async (name, request) => {
      const fold = deps.fold()
      const found = rowOf(fold, deps.branchId, name, deps.sources)
      if (found === null) return null
      const { row, source } = found
      const page = await readPage(source, row, { ...request, readThrough: fold.readThrough[name] ?? null })
      return { row, unit: source.unit, page, state: source.state?.(row) ?? null }
    },
  }
}

function rowOf(fold: FoldedSession, branchId: string, name: string, sources: HandleSources): { readonly row: HandleRow; readonly source: HandleSource } | null {
  if (name === CONVERSATION_HANDLE) {
    const row: HandleRow = { name, source: { kind: CONVERSATION_KIND, ref: branchId }, label: '', file: null, from: null, note: null }
    return { row, source: conversationSource(fold, branchId) }
  }
  const handle = fold.handles[name]
  if (handle === undefined) return null
  const source = sources.get(handle.source.kind)
  if (source === null) return null
  return { row: { ...handle, name }, source }
}

function conversationSource(fold: FoldedSession, branchId: string): HandleSource {
  const entries = numberedTimeline(fold, branchId)
  return {
    kind: CONVERSATION_KIND,
    unit: '条',
    defaultLimit: CONVERSATION_DEFAULT_LIMIT,
    extent: () => Promise.resolve({ first: 1, last: entries.length }),
    read: (_row, from, count) => Promise.resolve(entries.slice(from - 1, from - 1 + count).map((entry) => ({ number: entry.number, text: entryText(entry) }))),
  }
}

function entryText({ entry, deleted }: NumberedEntry): string {
  if (deleted) return '(已删除)'
  const lines = entryLines(entry)
  const head = entry.kind === 'user' ? `[${formatLocalTime(entry.message.time)}]` : null
  return [...(head === null ? [] : [head]), ...(lines.length === 0 ? ['(没有文字)'] : lines)].join('\n')
}
