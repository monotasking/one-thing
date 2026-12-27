import { numberedTimeline, type NumberedEntry } from '@onething/contract/session-branch'
import type { FoldedSession } from '@onething/contract/session-fold'
import type { HandleOpened, NoticeAttachment } from '@onething/contract/session-records'
import type { TaskIdentity } from '@onething/contract/stages'
import { entryLines, formatLocalTime } from '@onething/contract/session-turns'
import { readPage, type HandleAccess, type HandleGift, type HandleRange, type HandleRow, type HandleSource, type HandleSources } from '@onething/backend-next/handle'
import type { ExtensionTexts } from '@onething/backend-next/extension'
import { deliverableFile, OUTPUT_HANDLE_KIND } from '@onething/backend-next/toolkit'

export const CONVERSATION_HANDLE = '0'
export const CONVERSATION_KIND = 'conversation'
export const CONVERSATION_DEFAULT_LIMIT = 20

const GIFT_FILE_NAME_CHARS = 60

interface FoundHandle {
  readonly row: HandleRow
  readonly source: HandleSource
}

export interface SessionHandleDeps {
  readonly fold: () => FoldedSession
  readonly branchId: string
  readonly sources: HandleSources
  readonly reserve: () => number
  readonly append: (record: HandleOpened) => Promise<void>
  readonly identity: () => TaskIdentity
  readonly runId: string
  readonly keep: (text: string) => Promise<string>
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
    take: async (name, range) => {
      const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => deps.texts.section(SESSION_HANDLES_TEXT_FILE, key, { name, ...values })
      const found = rowOf(deps.fold(), deps.branchId, name, deps.sources, deps.identity)
      if (found === null) throw new Error(say('give-unknown'))
      const { row, source } = found
      if (range === null && row.file !== null) {
        const live = source.state?.(row)?.live === true
        if (!live && (await source.extent(row)) === null) throw new Error(say('give-gone'))
        return { source: row.source, label: row.label, file: row.file, live, byUser: false }
      }
      return partOf(found, range, say, deps.keep)
    },
    write: async (name, input) => {
      const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => deps.texts.section(SESSION_HANDLES_TEXT_FILE, key, { name, ...values })
      if (name === CONVERSATION_HANDLE) {
        const files = [...input.files, ...(input.gift === null ? [] : [await giftFile(input.gift)])]
        if (files.length === 0) throw new Error(say('own-text-only'))
        await deps.postFiles(input.text, files)
        return say('own-files', { count: files.length })
      }
      const named = deps.sources.namesOf(deps.identity()).find((entry) => entry.name === name)
      if (named === undefined) throw new Error(deps.sources.unavailable(deps.identity(), name) ?? say(/^\d+$/.test(name) ? 'number-not-writable' : 'unknown', { known: knownNames(deps.sources, deps.identity) }))
      const source = deps.sources.get(named.source.kind)
      if (!named.write || source?.write === undefined) throw new Error(say('read-only'))
      const accepted = input.gift === null || source.takesGift === true ? input : { ...input, files: [...input.files, await giftFile(input.gift)], gift: null }
      return source.write({ name, source: named.source, label: named.label, file: null, from: null, note: null }, { ...accepted, caller: { sessionId: deps.identity().id, runId: deps.runId } })
    },
    stop: async (name) => {
      const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => deps.texts.section(SESSION_HANDLES_TEXT_FILE, key, { name, ...values })
      const names = deps.sources.namesOf(deps.identity())
      const named = names.find((entry) => entry.name === name)
      if (named === undefined) throw new Error(say('unknown-to-stop', { known: names.filter((entry) => entry.read && deps.sources.get(entry.source.kind)?.stop !== undefined).map((entry) => `#${entry.name}`).join('、') || '(无)' }))
      const source = deps.sources.get(named.source.kind)
      if (source?.stop === undefined) throw new Error(say('not-stoppable'))
      return source.stop({ name, source: named.source, label: named.label, file: null, from: null, note: null }, { caller: { sessionId: deps.identity().id } })
    },
  }
}

async function partOf({ row, source }: FoundHandle, range: HandleRange | null, say: (key: string, values?: Readonly<Record<string, string | number>>) => string, keep: (text: string) => Promise<string>): Promise<HandleGift> {
  const extent = await source.extent(row)
  if (extent === null) throw new Error(say('give-gone'))
  const from = Math.max(range?.from ?? extent.first, extent.first)
  const to = Math.min(range?.to ?? extent.last, extent.last)
  if (from > to) throw new Error(say('give-empty', { first: extent.first, last: extent.last, unit: source.unit }))
  const items = await source.read(row, from, to - from + 1)
  const titled = items.length > 1 && items.some((item) => item.text.includes('\n'))
  const text = items.map((item) => (titled ? `${say('give-item', { number: item.number, unit: source.unit })}\n${item.text}` : item.text)).join('\n')
  const file = await keep(text)
  const label = say(from === to ? 'give-one' : 'give-part', { label: row.label === '' ? say('own-label') : row.label, from, to, unit: source.unit })
  return { source: { kind: OUTPUT_HANDLE_KIND, ref: file }, label, file, live: false, byUser: items.every((item) => item.byUser === true) }
}

async function giftFile(gift: HandleGift): Promise<NoticeAttachment> {
  const name = gift.label.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, GIFT_FILE_NAME_CHARS)
  return { ...(await deliverableFile(gift.file, gift.file)), name: `${name}.txt`, mime: 'text/plain' }
}

function knownNames(sources: HandleSources, identity: () => TaskIdentity): string {
  const writable = sources.namesOf(identity()).filter((entry) => entry.write).map((entry) => `#${entry.name}`)
  return ['#0', ...writable].join('、')
}

function rowOf(fold: FoldedSession, branchId: string, name: string, sources: HandleSources, identity: () => TaskIdentity): FoundHandle | null {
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

export function conversationSource(fold: FoldedSession, branchId: string = fold.currentBranchId): HandleSource {
  const entries = numberedTimeline(fold, branchId)
  return {
    kind: CONVERSATION_KIND,
    unit: '条',
    defaultLimit: CONVERSATION_DEFAULT_LIMIT,
    extent: () => Promise.resolve({ first: 1, last: entries.length }),
    read: (_row, from, count) => Promise.resolve(entries.slice(from - 1, from - 1 + count).map((entry) => ({ number: entry.number, text: entryText(entry), ...(saidByUser(entry) ? { byUser: true as const } : {}) }))),
  }
}

function saidByUser({ entry, deleted }: NumberedEntry): boolean {
  return !deleted && entry.kind === 'user' && entry.message.source === 'user'
}

function entryText({ entry, deleted }: NumberedEntry): string {
  if (deleted) return '(已删除)'
  const lines = entryLines(entry)
  const head = entry.kind === 'user' ? `[${formatLocalTime(entry.message.time)}]` : null
  return [...(head === null ? [] : [head]), ...(lines.length === 0 ? ['(没有文字)'] : lines)].join('\n')
}
