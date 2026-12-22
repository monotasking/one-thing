import { numberedTimeline, type NumberedEntry } from '@onething/contract/session-branch'
import type { FoldedSession } from '@onething/contract/session-fold'
import type { HandleOpened, NoticeAttachment } from '@onething/contract/session-records'
import type { TaskIdentity } from '@onething/contract/stages'
import { entryLines, formatLocalTime } from '@onething/contract/session-turns'
import { readPage, type HandleAccess, type HandleRow, type HandleSource, type HandleSources } from '@onething/backend-next/handle'
import type { ExtensionTexts } from '@onething/backend-next/extension'

export const CONVERSATION_HANDLE = '0'
export const CONVERSATION_KIND = 'conversation'
export const CONVERSATION_DEFAULT_LIMIT = 20

export interface SessionHandleDeps {
  readonly fold: () => FoldedSession
  readonly branchId: string
  readonly sources: HandleSources
  readonly reserve: () => number
  readonly append: (record: HandleOpened) => Promise<void>
  readonly identity: () => TaskIdentity
  readonly runId: string
  readonly postFiles: (text: string | null, files: readonly NoticeAttachment[]) => Promise<void>
  readonly texts: ExtensionTexts
}

export const SESSION_HANDLES_TEXT_FILE = 'session/session-handles.md'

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
      const found = rowOf(fold, deps.branchId, name, deps.sources, deps.identity)
      if (found === null) return null
      const { row, source } = found
      const page = await readPage(source, row, { ...request, readThrough: fold.readThrough[name] ?? null })
      return { row, unit: source.unit, page, state: source.state?.(row) ?? null }
    },
    write: async (name, input) => {
      const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => deps.texts.section(SESSION_HANDLES_TEXT_FILE, key, { name, ...values })
      if (name === CONVERSATION_HANDLE) {
        if (input.files.length === 0) throw new Error(say('own-text-only'))
        await deps.postFiles(input.text, input.files)
        return say('own-files', { count: input.files.length })
      }
      const named = deps.sources.namesOf(deps.identity()).find((entry) => entry.name === name)
      if (named === undefined) throw new Error(say(/^\d+$/.test(name) ? 'number-not-writable' : 'unknown', { known: knownNames(deps.sources, deps.identity) }))
      const source = deps.sources.get(named.source.kind)
      if (!named.write || source?.write === undefined) throw new Error(say('read-only'))
      return source.write({ name, source: named.source, label: named.label, file: null, from: null, note: null }, { ...input, caller: { sessionId: deps.identity().id, runId: deps.runId } })
    },
  }
}

function knownNames(sources: HandleSources, identity: () => TaskIdentity): string {
  const writable = sources.namesOf(identity()).filter((entry) => entry.write).map((entry) => `#${entry.name}`)
  return ['#0', ...writable].join('、')
}

function rowOf(fold: FoldedSession, branchId: string, name: string, sources: HandleSources, identity: () => TaskIdentity): { readonly row: HandleRow; readonly source: HandleSource } | null {
  if (name === CONVERSATION_HANDLE) {
    const row: HandleRow = { name, source: { kind: CONVERSATION_KIND, ref: branchId }, label: '', file: null, from: null, note: null }
    return { row, source: conversationSource(fold, branchId) }
  }
  const handle = fold.handles[name]
  if (handle === undefined) {
    const named = sources.namesOf(identity()).find((entry) => entry.name === name && entry.read)
    const source = named === undefined ? null : sources.get(named.source.kind)
    return named === undefined || source === null ? null : { row: { name, source: named.source, label: named.label, file: null, from: null, note: null }, source }
  }
  const source = sources.get(handle.source.kind)
  if (source === null) return null
  return { row: { ...handle, name }, source }
}

export function conversationSource(fold: FoldedSession, branchId: string): HandleSource {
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
