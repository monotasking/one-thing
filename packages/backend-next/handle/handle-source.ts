import type { HandleSourceRef, NoticeAttachment } from '@onething/contract/session-records'
import type { OpenName, TaskIdentity } from '@onething/contract/stages'
import type { HandlePage, PageRequest } from './handle-page.js'

export const FILE_LINES_DEFAULT_LIMIT = 400

export interface HandleRow {
  readonly name: string
  readonly source: HandleSourceRef
  readonly label: string
  readonly file: string | null
  readonly from: string | null
  readonly note: string | null
}

export interface HandleItem {
  readonly number: number
  readonly text: string
  readonly byUser?: true
}

export interface HandleExtent {
  readonly first: number
  readonly last: number
}

export interface HandleState {
  readonly key: string
  readonly live?: true
  readonly values?: Readonly<Record<string, string | number>>
}

export interface HandleRange {
  readonly from: number
  readonly to: number
}

export interface HandleGift {
  readonly source: HandleSourceRef
  readonly label: string
  readonly file: string
  readonly live: boolean
  readonly byUser: boolean
}

export interface HandleWrite {
  readonly text: string | null
  readonly files: readonly NoticeAttachment[]
  readonly gift: HandleGift | null
  readonly caller: { readonly sessionId: string; readonly runId: string }
}

export interface HandleStop {
  readonly caller: { readonly sessionId: string }
}

export interface HandleSource {
  readonly kind: string
  readonly unit: string
  readonly defaultLimit: number
  readonly takesGift?: true
  extent(row: HandleRow): Promise<HandleExtent | null>
  read(row: HandleRow, from: number, count: number): Promise<readonly HandleItem[]>
  state?(row: HandleRow): HandleState | null
  write?(row: HandleRow, input: HandleWrite): Promise<string>
  stop?(row: HandleRow, input: HandleStop): Promise<string>
}

export interface NamedHandle extends OpenName {
  readonly source: HandleSourceRef
}

export type HandleNamer = (identity: TaskIdentity) => readonly (NamedHandle & { readonly unavailable?: string })[]

export interface HandleDraft {
  readonly source: HandleSourceRef
  readonly label: string
  readonly file: string | null
  readonly from?: string
  readonly note?: string
}

export interface HandleReading {
  readonly row: HandleRow
  readonly unit: string
  readonly page: HandlePage
  readonly state: HandleState | null
}

export interface HandleAccess {
  open(draft: (name: number) => HandleDraft): Promise<number>
  read(name: string, request: Omit<PageRequest, 'readThrough'>): Promise<HandleReading | null>
  take(name: string, range: HandleRange | null): Promise<HandleGift>
  write(name: string, input: Omit<HandleWrite, 'caller'>): Promise<string>
  stop(name: string): Promise<string>
}

export interface HandleSources {
  get(kind: string): HandleSource | null
  register(source: HandleSource): () => void
  registerNamer(namer: HandleNamer): () => void
  namesOf(identity: TaskIdentity): readonly NamedHandle[]
  unavailable(identity: TaskIdentity, name: string): string | null
}

export function createHandleSources(initial: readonly HandleSource[]): HandleSources {
  const byKind = new Map<string, HandleSource>()
  const namers = new Set<HandleNamer>()
  const sources: HandleSources = {
    get: (kind) => byKind.get(kind) ?? null,
    register: (source) => {
      if (byKind.has(source.kind)) throw new Error(`打开表已经有来源 ${source.kind}`)
      byKind.set(source.kind, source)
      return () => { if (byKind.get(source.kind) === source) byKind.delete(source.kind) }
    },
    registerNamer: (namer) => {
      namers.add(namer)
      return () => { namers.delete(namer) }
    },
    namesOf: (identity) => [...namers].flatMap((namer) => namer(identity)).filter((entry) => entry.unavailable === undefined),
    unavailable: (identity, name) => [...namers].flatMap((namer) => namer(identity)).find((entry) => entry.name === name)?.unavailable ?? null,
  }
  for (const source of initial) sources.register(source)
  return sources
}
