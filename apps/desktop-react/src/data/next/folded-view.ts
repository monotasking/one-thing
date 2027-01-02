import { branchTimeline, onBranchChain, onChain, type TimelineUser } from '@onething/contract/session-branch'
import type {
  FoldedAssistantMessage,
  FoldedBranch,
  FoldedCompaction,
  FoldedMessage,
  FoldedNotice,
  FoldedPart,
  FoldedPermission,
  FoldedSession,
  FoldedUserMessage,
} from '@onething/contract/session-fold'
import { RUN_RESUME_SOURCE } from '@onething/contract/run-resume'
import { ROOT_BRANCH_ID, type NoticeKind, type ToolResult } from '@onething/contract/session-records'
import { isRef, type Inline, type Ref } from '@onething/contract/shapes'
import type { TurnBlock } from '@onething/contract/stages'
import { formatBytes } from '../../format/quantity'
import { t, type MessageKey } from '../../i18n'
import { runFaultOf } from '../run-fault'
import type { LedgerNotice, ProjectedBranches, ProjectedExtensionMarks, ProjectedFailedRun, ProjectedMessage, ProjectedMessageStop, ProjectedTurnContext, ProjectedWriter } from '../chat-view-types'
import type { ChatToolResultRef } from '../page-results'
import { EXT_MESSAGE_VIEWS, extRecordsOf, type ExtMessageView } from './ext-views'
import type { LoadedRange } from './session-pages'


export interface LivePart {
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'image' | 'tool_input'
  readonly text: string
  readonly seq: number
  readonly tool?: { readonly id: string; readonly name: string }
  readonly at?: number
}

export interface ToolTail {
  readonly runId: string
  readonly seq: number
  readonly outputTail: string
  readonly at: number
}

export type BlobBody =
  | { readonly text: string }
  | { readonly base64: string; readonly mime: string | null }
  | { readonly failed: true }

export type FullOutput = { readonly text: string } | { readonly cleared: true }

export interface ViewExtras {
  readonly tails?: ReadonlyMap<string, ToolTail>
  readonly blobs?: ReadonlyMap<string, BlobBody>
  readonly fullOutputs?: ReadonlyMap<string, FullOutput>
  readonly branchId?: string
  readonly loaded?: LoadedRange
}

export interface FoldedView {
  readonly messages: ProjectedMessage[]
  readonly activeMessageId?: string
  readonly activeRunId?: string
  readonly missingBlobs: readonly Ref[]
  readonly ledgerNotices: readonly LedgerNotice[]
  readonly shownRuns: ReadonlySet<string>
  readonly forkPoints: ReadonlyMap<string, string | null>
}

export const COMPACT_SEAM_ID_PREFIX = 'compact:'

type ContentPart = NonNullable<ProjectedMessage['contentParts']>[number]
type ToolCall = NonNullable<ProjectedMessage['toolCalls']>[number]
type Step = NonNullable<ProjectedMessage['steps']>[number]
type ToolPart = Extract<FoldedPart, { kind: 'tool' }>

export const RESULT_PREVIEW_CHARS = 200

const RESULT_FACTS: Readonly<Record<string, (text: string) => Record<string, unknown> | undefined>> = {
  bash: bashExitFacts,
}

function bashExitFacts(text: string): Record<string, unknown> | undefined {
  const match = /\[exit (\d+)\]\s*$/.exec(text.slice(-48))
  return match ? { exitCode: Number(match[1]) } : undefined
}

const NO_REFS: readonly Ref[] = Object.freeze([])

interface Deps {
  readonly textRefs: readonly Ref[]
  readonly resultRefs: ReadonlyArray<readonly [string, string]>
  readonly fullCalls: readonly string[]
}

const NO_DEPS: Deps = Object.freeze({ textRefs: NO_REFS, resultRefs: [], fullCalls: [] })

const depsCache = new WeakMap<FoldedMessage, Deps>()
const messageCache = new WeakMap<FoldedMessage, { key: string; message: ProjectedMessage }>()
const toolCache = new WeakMap<ToolPart, { key: string; call: ToolCall; step: Step }>()
const askCache = new WeakMap<readonly FoldedPermission[], Asks>()

interface Asks {
  readonly waiting: ReadonlySet<string>
  readonly aborted: ReadonlySet<string>
}

export function foldedView(fold: FoldedSession, live: Iterable<LivePart> = [], extras: ViewExtras = {}): FoldedView {
  const layout = layoutOf(fold, extras.branchId ?? fold.currentBranchId, extras.loaded)
  const byRun = groupLiveByRun(live)
  const asks = asksOf(fold.permissions)
  const ext = extIndexOf(fold)
  const messages: ProjectedMessage[] = []
  const missing = new Map<string, Ref>()
  for (const slot of layout.slots) {
    if (slot.kind === 'seam') {
      const ref = refOf(slot.compaction.summary)
      if (ref && !extras.blobs?.has(ref.hash)) missing.set(ref.hash, ref)
      messages.push(projectSeam(slot, extras))
      continue
    }
    const deps = depsOf(slot.message)
    for (const ref of deps.textRefs) if (!extras.blobs?.has(ref.hash)) missing.set(ref.hash, ref)
    if (slot.kind === 'user') {
      const base = project(slot.message, deps, [], asks, extras)
      const withContext = slot.blocks ? withTurnContext(base, slot.blocks, extras, missing) : base
      messages.push(withFields(withContext, turnFieldsOf(slot, ext)))
      continue
    }
    const runLive = slot.message.status === 'streaming' ? (byRun.get(slot.message.id) ?? []) : []
    const projected = slot.segment === null
      ? project(slot.message, deps, runLive, asks, extras)
      : projectSegment(slot.message, slot.segment, deps, runLive, asks, extras)
    messages.push(slot.segment === null || slot.segment.last ? withFields(projected, answerFieldsOf(slot.message.id, ext)) : projected)
  }
  const missingBlobs = missing.size === 0 ? NO_REFS : [...missing.values()]
  return {
    messages,
    ...(layout.activeMessageId !== undefined ? { activeMessageId: layout.activeMessageId, activeRunId: layout.activeRunId } : {}),
    missingBlobs,
    ledgerNotices: layout.notices,
    shownRuns: layout.shownRuns,
    forkPoints: layout.forkPoints,
  }
}


interface Segment {
  readonly id: string
  readonly from: number
  readonly to: number
  readonly last: boolean
  readonly time: number
}

interface BlockPair {
  readonly prev: readonly TurnBlock[] | null
  readonly cur: readonly TurnBlock[]
}

type Slot =
  | {
    readonly kind: 'user'
    readonly message: FoldedUserMessage
    readonly blocks?: BlockPair
    readonly branches?: ProjectedBranches
    readonly turnStart: boolean
    readonly forkKey: string | null | undefined
  }
  | { readonly kind: 'run'; readonly message: FoldedAssistantMessage; readonly segment: Segment | null }
  | { readonly kind: 'seam'; readonly compaction: FoldedCompaction; readonly count: number }

type PlacedSeam = Extract<Slot, { kind: 'seam' }> & { readonly at: number }

interface Layout {
  readonly slots: readonly Slot[]
  readonly notices: readonly LedgerNotice[]
  readonly activeMessageId?: string
  readonly activeRunId?: string
  readonly shownRuns: ReadonlySet<string>
  readonly forkPoints: ReadonlyMap<string, string | null>
}

const NO_NOTICES: readonly LedgerNotice[] = Object.freeze([])
const NO_RUNS: ReadonlySet<string> = new Set()
const NO_FORK_POINTS: ReadonlyMap<string, string | null> = new Map()
const layoutCache = new WeakMap<FoldedSession, Map<string, { readonly loaded: LoadedRange | undefined; readonly layout: Layout }>>()

function slotId(slot: Slot): string {
  if (slot.kind === 'seam') return `${COMPACT_SEAM_ID_PREFIX}${slot.compaction.seq}`
  if (slot.kind === 'run') return slot.segment?.id ?? slot.message.id
  return slot.message.id
}

interface RunGroup {
  readonly message: FoldedAssistantMessage
  readonly from: number
  to: number
  readonly at: number
  readonly time: number
}

type Group = { readonly user: TimelineUser } | { readonly run: RunGroup }

function layoutOf(fold: FoldedSession, branchId: string, loaded: LoadedRange | undefined): Layout {
  const byBranch = layoutCache.get(fold) ?? new Map<string, { readonly loaded: LoadedRange | undefined; readonly layout: Layout }>()
  layoutCache.set(fold, byBranch)
  const hit = byBranch.get(branchId)
  if (hit && hit.loaded === loaded) return hit.layout
  const onBranch = loaded ? onChain(loaded.chain) : onBranchChain(fold, branchId)
  const timeline = loaded ? branchTimeline(fold, branchId).filter((entry) => onBranch(entry.message)) : branchTimeline(fold, branchId)
  const visible = fold.messages.filter((m) => onBranch(m) && !m.deleted)
  const forks = forksOf(fold.branches)
  const chain = chainOf(fold.branches, branchId)
  const starters = turnStartersOf(fold.messages)
  const placedIds = new Set(timeline.map((entry) => entry.message.id))
  const unplaced: TimelineUser[] = visible.flatMap((m) => (m.role === 'user' && !placedIds.has(m.id) ? [{ kind: 'user' as const, message: m, at: m.seq }] : []))

  const groups: Group[] = []
  const blocks = new Map<string, BlockPair>()
  let prevBlocks: readonly TurnBlock[] | null = loaded?.blocksBefore ?? null
  let firstWordsSinceStep: FoldedUserMessage | null = null
  const runsSeen = new Set<string>()
  for (const entry of [...timeline, ...unplaced]) {
    if (entry.kind === 'user') {
      firstWordsSinceStep ??= entry.message
      groups.push({ user: entry })
      continue
    }
    const message = entry.message
    const previous = groups.at(-1)
    const requestIndex = entry.requestIndex ?? 0
    if (previous !== undefined && 'run' in previous && previous.run.message.id === message.id) {
      previous.run.to = requestIndex + 1
    } else {
      const continued = runsSeen.has(message.id)
      runsSeen.add(message.id)
      groups.push({ run: { message, from: requestIndex, to: requestIndex + 1, at: entry.at, time: continued ? (firstWordsSinceStep?.time ?? message.time) : message.time } })
      if (!continued) {
        if (!blocks.has(message.userMessageId)) blocks.set(message.userMessageId, { prev: prevBlocks, cur: message.environmentBlocks })
        prevBlocks = message.environmentBlocks
      }
    }
    firstWordsSinceStep = null
  }
  const segmentCount = new Map<string, number>()
  for (const group of groups) if ('run' in group) segmentCount.set(group.run.message.id, (segmentCount.get(group.run.message.id) ?? 0) + 1)

  const before = loaded?.messagesBefore ?? 0
  const positions = new Map(visible.map((m, index) => [m.id, index]))
  const positionOfMessage = (id: string): number | undefined => positions.get(id) ?? positions.get(id.split('#')[0] ?? id)
  const seams: PlacedSeam[] = fold.compactions
    .flatMap((compaction) => {
      const at = positionOfMessage(compaction.throughMessageId)
      return at === undefined ? [] : [{ kind: 'seam' as const, compaction, count: before + at + 1, at }]
    })
    .sort((a, b) => a.at - b.at || a.compaction.seq - b.compaction.seq)
  const notices = fold.notices.filter(onBranch)

  const slots: Slot[] = []
  const rows: LedgerNotice[] = []
  let waiting: FoldedNotice[] = []
  let nextNotice = 0
  let nextSeam = 0
  const emit = (slot: Slot): void => {
    const id = slotId(slot)
    for (const notice of waiting) rows.push(noticeRow(notice, id, fold.meta.id))
    waiting = []
    slots.push(slot)
  }
  const flushBefore = (atSeq: number, atPosition: number): void => {
    for (;;) {
      const notice = notices[nextNotice]
      const seam = seams[nextSeam]
      const seamDue = seam !== undefined && seam.at < atPosition
      const noticeDue = notice !== undefined && notice.seq < atSeq
      if (noticeDue && (!seamDue || notice.seq < seam.compaction.seq)) {
        waiting.push(notice)
        nextNotice += 1
        continue
      }
      if (!seamDue) return
      nextSeam += 1
      emit(seam)
    }
  }

  let activeMessageId: string | undefined
  let activeRunId: string | undefined
  const shown = new Map<string, number>()
  const forkPoints = new Map<string, string | null>()
  let previous: FoldedMessage | null | undefined = loaded !== undefined && loaded.messagesBefore > 0 ? undefined : null
  for (const group of groups) {
    if ('user' in group) {
      const { message } = group.user
      flushBefore(group.user.at, positionOfMessage(message.id) ?? Number.POSITIVE_INFINITY)
      const branches = versionsAt(message, previous, fold, forks, chain, loaded === undefined)
      const forkKey = previous === undefined ? undefined : (previous?.id ?? null)
      const turnStart = starters.has(message.id) && message.origin.sessionId === fold.meta.id && message.queuedFor === undefined
      if (turnStart && forkKey !== undefined) forkPoints.set(message.id, forkKey)
      emit({ kind: 'user', message, ...(blocks.has(message.id) ? { blocks: blocks.get(message.id) } : {}), ...(branches ? { branches } : {}), turnStart, forkKey })
      previous = message
      continue
    }
    previous = group.run.message
    const { message, from, to, at, time } = group.run
    flushBefore(at, positionOfMessage(message.id) ?? Number.POSITIVE_INFINITY)
    const index = shown.get(message.id) ?? 0
    shown.set(message.id, index + 1)
    const total = segmentCount.get(message.id) ?? 1
    const last = index === total - 1
    let id = message.id
    if (total === 1) {
      emit({ kind: 'run', message, segment: null })
    } else {
      if (!last && !message.parts.some((p) => p.requestIndex >= from && p.requestIndex < to)) continue
      id = index === 0 ? message.id : `${message.id}#${from}`
      emit({ kind: 'run', message, segment: { id, from: index === 0 ? 0 : from, to: last ? Number.POSITIVE_INFINITY : to, last, time } })
    }
    if (last && message.status === 'streaming') {
      activeMessageId = id
      activeRunId = message.id
    }
  }
  flushBefore(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)
  for (const notice of waiting) rows.push(noticeRow(notice, undefined, fold.meta.id))

  const layout: Layout = {
    slots,
    notices: rows.length === 0 ? NO_NOTICES : rows,
    ...(activeMessageId !== undefined ? { activeMessageId, activeRunId } : {}),
    shownRuns: shown.size === 0 ? NO_RUNS : new Set(shown.keys()),
    forkPoints: forkPoints.size === 0 ? NO_FORK_POINTS : forkPoints,
  }
  byBranch.set(branchId, { loaded, layout })
  return layout
}


type Forks = ReadonlyMap<string | null, readonly FoldedBranch[]>

const forkCache = new WeakMap<FoldedSession['branches'], Forks>()

function forksOf(branches: FoldedSession['branches']): Forks {
  const hit = forkCache.get(branches)
  if (hit) return hit
  const forks = new Map<string | null, FoldedBranch[]>()
  for (const branch of Object.values(branches)) {
    if (branch.parentBranchId === null) continue
    forks.set(branch.fromMessageId, [...(forks.get(branch.fromMessageId) ?? []), branch])
  }
  forkCache.set(branches, forks)
  return forks
}

function chainOf(branches: FoldedSession['branches'], branchId: string): ReadonlySet<string> {
  const chain = new Set<string>()
  for (let at: string | null = branchId; at !== null && !chain.has(at); at = branches[at]?.parentBranchId ?? null) chain.add(at)
  return chain
}

const starterCache = new WeakMap<readonly FoldedMessage[], ReadonlySet<string>>()

function turnStartersOf(messages: readonly FoldedMessage[]): ReadonlySet<string> {
  const hit = starterCache.get(messages)
  if (hit) return hit
  const starters = new Set<string>()
  for (const message of messages) if (message.role === 'assistant') starters.add(message.userMessageId)
  starterCache.set(messages, starters)
  return starters
}

function firstOwnOf(fold: FoldedSession, branchId: string, afterSeq = 0): FoldedMessage | undefined {
  let first: FoldedMessage | undefined
  for (const message of fold.messages) {
    if (message.branchId === branchId && !message.deleted && message.seq > afterSeq && (first === undefined || message.seq < first.seq)) first = message
  }
  return first
}

function versionsAt(message: FoldedUserMessage, previous: FoldedMessage | null | undefined, fold: FoldedSession, forks: Forks, chain: ReadonlySet<string>, full: boolean): ProjectedBranches | undefined {
  const retriesOf = (user: FoldedMessage): readonly FoldedBranch[] => (forks.get(user.id) ?? []).filter((branch) => branch.parentBranchId === user.branchId)
  if (previous === undefined || previous?.role === 'user') {
    const children = retriesOf(message)
    return children.length === 0 ? undefined : versionsOf([message.branchId, ...children.map((branch) => branch.id)], chain, { base: message.branchId, seq: message.seq }, fold)
  }
  const forkId = previous?.id ?? null
  const forkBranch = previous?.branchId ?? ROOT_BRANCH_ID
  const edits = (forks.get(forkId) ?? []).filter((branch) => branch.parentBranchId === forkBranch)
  const own = fold.branches[message.branchId]
  const isEdit = message.branchId !== forkBranch && own?.fromMessageId === forkId && own.parentBranchId === forkBranch
  const after = isEdit ? firstOwnOf(fold, forkBranch, previous?.seq ?? 0) : message
  const original: FoldedMessage | null | undefined = after === undefined ? (full ? null : undefined) : after.role === 'user' ? after : null
  const heads: FoldedMessage[] = [message]
  if (original) heads.push(original)
  for (const branch of edits) {
    const head = firstOwnOf(fold, branch.id)
    if (head?.role === 'user') heads.push(head)
  }
  const candidates = new Set<string>(edits.map((branch) => branch.id))
  for (const head of heads) for (const branch of retriesOf(head)) candidates.add(branch.id)
  const base = isEdit ? forkBranch : message.branchId
  candidates.delete(base)
  const ids = [...(original === null ? [] : [base]), ...Object.values(fold.branches).filter((branch) => candidates.has(branch.id)).map((branch) => branch.id)]
  return ids.length < 2 ? undefined : versionsOf(ids, chain, { base, seq: previous?.seq ?? 0 }, fold)
}

interface Fork {
  readonly base: string
  readonly seq: number
}

function versionsOf(ids: readonly string[], chain: ReadonlySet<string>, fork: Fork, fold: FoldedSession): ProjectedBranches {
  const current = currentVersionAt(ids, fork, fold)
  const shown = [...chain].map((id) => ids.indexOf(id)).find((index) => index >= 0) ?? 0
  return { index: shown, ids, ...(current === undefined ? {} : { current }) }
}

function currentVersionAt(ids: readonly string[], fork: Fork, fold: FoldedSession): number | undefined {
  const chain = [...chainOf(fold.branches, fold.currentBranchId)]
  const depth = chain.findIndex((id) => ids.includes(id))
  if (depth < 0) return undefined
  const version = chain[depth]!
  if (version === fork.base && depth > 0) {
    const leftAt = fold.branches[chain[depth - 1]!]?.fromMessageId
    const left = fold.messages.find((message) => message.id === leftAt)
    if (left === undefined || left.seq <= fork.seq) return undefined
  }
  return ids.indexOf(version)
}


const extCache = new WeakMap<FoldedSession, ReadonlyMap<ExtMessageView, ReadonlyMap<string | null, object>>>()

function extIndexOf(fold: FoldedSession): ReadonlyMap<ExtMessageView, ReadonlyMap<string | null, object>> {
  const hit = extCache.get(fold)
  if (hit) return hit
  const index = new Map<ExtMessageView, ReadonlyMap<string | null, object>>()
  for (const view of EXT_MESSAGE_VIEWS) {
    const records = extRecordsOf(fold, view.ext)
    if (records.length > 0) index.set(view, view.index(records, fold))
  }
  extCache.set(fold, index)
  return index
}

type Fields = Readonly<Record<string, unknown>>

function turnFieldsOf(slot: Extract<Slot, { kind: 'user' }>, ext: ReadonlyMap<ExtMessageView, ReadonlyMap<string | null, object>>): Fields | undefined {
  const fields: Record<string, unknown> = {}
  if (slot.branches) fields.branches = slot.branches
  if (slot.turnStart) fields.turnStart = true
  if (slot.forkKey !== undefined) {
    for (const [view, byKey] of ext) {
      if (view.on !== 'turn') continue
      const value = byKey.get(slot.forkKey)
      if (value) fields[view.field] = value
    }
  }
  return Object.keys(fields).length === 0 ? undefined : fields
}

function answerFieldsOf(runId: string, ext: ReadonlyMap<ExtMessageView, ReadonlyMap<string | null, object>>): Fields | undefined {
  let fields: Record<string, unknown> | undefined
  for (const [view, byKey] of ext) {
    if (view.on !== 'answer') continue
    const value = byKey.get(runId)
    if (value) (fields ??= {})[view.field] = value
  }
  return fields
}

const objectIds = new WeakMap<object, number>()
let nextObjectId = 0

function fieldKey(name: string, value: unknown): string {
  if (name === 'branches') {
    const branches = value as ProjectedBranches
    return `${branches.index}:${branches.current ?? ''}:${branches.ids.join(',')}`
  }
  if (typeof value !== 'object' || value === null) return String(value)
  let id = objectIds.get(value)
  if (id === undefined) {
    nextObjectId += 1
    id = nextObjectId
    objectIds.set(value, id)
  }
  return `#${id}`
}

const fieldsCache = new WeakMap<ProjectedMessage, { key: string; message: ProjectedMessage }>()

function withFields(base: ProjectedMessage, fields: Fields | undefined): ProjectedMessage {
  if (!fields) return base
  const key = Object.entries(fields).map(([name, value]) => `${name}=${fieldKey(name, value)}`).join('|')
  const hit = fieldsCache.get(base)
  if (hit && hit.key === key) return hit.message
  const message: ProjectedMessage = { ...base, ...fields }
  fieldsCache.set(base, { key, message })
  return message
}

const NOTICE_WHO: Readonly<Record<NoticeKind, MessageKey>> = {
  reply: 'chat.ledgerNotice.reply',
  permission: 'chat.ledgerNotice.permission',
  status: 'chat.ledgerNotice.status',
  file: 'chat.ledgerNotice.file',
}

const noticeCache = new WeakMap<FoldedNotice, { before: string | undefined; row: LedgerNotice }>()

function noticeRow(notice: FoldedNotice, before: string | undefined, selfId: string): LedgerNotice {
  const hit = noticeCache.get(notice)
  if (hit && hit.before === before) return hit.row
  const from = notice.from.title ?? t('chat.ledgerNotice.someSession')
  const names = notice.attachments.map((attachment) => attachment.name)
  const row: LedgerNotice = {
    id: notice.id,
    ...(before !== undefined ? { beforeMessageId: before } : {}),
    level: notice.kind === 'permission' ? 'warn' : 'info',
    who: t(NOTICE_WHO[notice.kind], { from }),
    message: names.length > 0 ? `${notice.text}\n${t('chat.ledgerNotice.attachments', { names: names.join(' · ') })}` : notice.text,
    ...(notice.from.sessionId !== selfId ? { openSessionId: notice.from.sessionId } : {}),
  }
  noticeCache.set(notice, { before, row })
  return row
}


const seamCache = new WeakMap<FoldedCompaction, { key: string; message: ProjectedMessage }>()

function projectSeam(slot: Extract<Slot, { kind: 'seam' }>, extras: ViewExtras): ProjectedMessage {
  const ref = refOf(slot.compaction.summary)
  const key = `${slot.count}|${ref ? blobMark(extras.blobs?.get(ref.hash)) : ''}`
  const hit = seamCache.get(slot.compaction)
  if (hit && hit.key === key) return hit.message
  const message: ProjectedMessage = {
    id: `${COMPACT_SEAM_ID_PREFIX}${slot.compaction.seq}`,
    role: 'system',
    content: JSON.stringify({
      type: 'context-compact',
      status: 'completed',
      summary: textOf(slot.compaction.summary, extras),
      compactedMessageCount: slot.count,
      compactedThroughMessageId: slot.compaction.throughMessageId,
    }),
    timestamp: slot.compaction.time,
    eventSeq: slot.compaction.seq,
  }
  seamCache.set(slot.compaction, { key, message })
  return message
}


const deltaCache = new WeakMap<readonly TurnBlock[], { prev: readonly TurnBlock[] | null; marks: string; delta: ProjectedTurnContext | null }>()
const turnContextCache = new WeakMap<ProjectedMessage, { delta: ProjectedTurnContext; message: ProjectedMessage }>()

function withTurnContext(base: ProjectedMessage, pair: BlockPair, extras: ViewExtras, missing: Map<string, Ref>): ProjectedMessage {
  const delta = turnContextOf(pair, extras, missing)
  if (delta === null) return base
  const hit = turnContextCache.get(base)
  if (hit && hit.delta === delta) return hit.message
  const message: ProjectedMessage = { ...base, turnContext: delta }
  turnContextCache.set(base, { delta, message })
  return message
}

function turnContextOf(pair: BlockPair, extras: ViewExtras, missing: Map<string, Ref>): ProjectedTurnContext | null {
  const marks = blockMarks(pair.prev, extras, missing) + '/' + blockMarks(pair.cur, extras, missing)
  const hit = deltaCache.get(pair.cur)
  if (hit && hit.prev === pair.prev && hit.marks === marks) return hit.delta
  const before = new Map((pair.prev ?? []).map((block) => [block.key, block.text]))
  const set: Record<string, string> = {}
  let changed = false
  for (const block of pair.cur) {
    const was = before.get(block.key)
    if (was !== undefined && sameInline(was, block.text)) continue
    set[block.key] = textOf(block.text, extras)
    changed = true
  }
  const keys = new Set(pair.cur.map((block) => block.key))
  const removed = (pair.prev ?? []).filter((block) => !keys.has(block.key)).map((block) => block.key)
  const delta = !changed && removed.length === 0 ? null : { ...(changed ? { set } : {}), ...(removed.length > 0 ? { removed } : {}) }
  deltaCache.set(pair.cur, { prev: pair.prev, marks, delta })
  return delta
}

function blockMarks(blocks: readonly TurnBlock[] | null, extras: ViewExtras, missing: Map<string, Ref>): string {
  if (blocks === null) return ''
  let marks = ''
  for (const block of blocks) {
    if (typeof block.text === 'string') continue
    const ref = refOf(block.text)
    if (!ref) continue
    const body = extras.blobs?.get(ref.hash)
    if (!body) missing.set(ref.hash, ref)
    marks += blobMark(body)
  }
  return marks
}

function sameInline(a: Inline, b: Inline): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b
  return refOf(a)?.hash === refOf(b)?.hash
}


const segmentMemo = new Map<string, { key: string; parts: readonly FoldedPart[]; message: ProjectedMessage }>()
const SEGMENT_MEMO_CAP = 256

function projectSegment(message: FoldedAssistantMessage, segment: Segment, deps: Deps, live: readonly LivePart[], asks: Asks, extras: ViewExtras): ProjectedMessage {
  const parts = message.parts.filter((part) => part.requestIndex >= segment.from && part.requestIndex < segment.to)
  const own = live.filter((part) => part.requestIndex >= segment.from && part.requestIndex < segment.to)
  const key = `${message.status}|${segment.last ? `${message.error?.message ?? message.rejectedReason ?? ''}|${message.finish ?? ''}` : ''}|${segment.time}|${messageKey(message, deps, own, asks, extras)}`
  const hit = segmentMemo.get(segment.id)
  if (hit && hit.key === key && hit.parts.length === parts.length && hit.parts.every((part, index) => part === parts[index])) return hit.message
  const projected = projectAssistant(message, own, asks, extras, { id: segment.id, parts, last: segment.last, time: segment.time, first: segment.id === message.id })
  if (!segmentMemo.has(segment.id) && segmentMemo.size >= SEGMENT_MEMO_CAP) {
    const oldest = segmentMemo.keys().next().value
    if (oldest !== undefined) segmentMemo.delete(oldest)
  }
  segmentMemo.set(segment.id, { key, parts, message: projected })
  return projected
}

export function projectFoldedMessage(message: FoldedMessage, extras: ViewExtras = {}): ProjectedMessage {
  return project(message, depsOf(message), [], NO_ASKS, extras)
}

const NO_ASKS: Asks = Object.freeze({ waiting: new Set<string>(), aborted: new Set<string>() })

function project(message: FoldedMessage, deps: Deps, live: readonly LivePart[], asks: Asks, extras: ViewExtras): ProjectedMessage {
  const key = messageKey(message, deps, live, asks, extras)
  const hit = messageCache.get(message)
  if (hit && hit.key === key) return hit.message
  const projected = message.role === 'user' ? projectUser(message, extras) : projectAssistant(message, live, asks, extras)
  messageCache.set(message, { key, message: projected })
  return projected
}

function messageKey(message: FoldedMessage, deps: Deps, live: readonly LivePart[], asks: Asks, extras: ViewExtras): string {
  let key = deps === NO_DEPS ? '' : depsKey(deps, extras)
  if (message.role !== 'assistant' || message.status !== 'streaming') return key
  key += '#'
  for (const part of live) key += `${part.requestIndex}.${part.partIndex}.${part.seq}|`
  for (const part of message.parts) {
    if (part.kind !== 'tool' || part.status === 'done') continue
    key += `${part.id}:${asks.waiting.has(part.id) ? 'w' : ''}${extras.tails?.get(part.id)?.seq ?? ''}|`
  }
  return key
}

function depsKey(deps: Deps, extras: ViewExtras): string {
  let key = ''
  for (const ref of deps.textRefs) key += blobMark(extras.blobs?.get(ref.hash))
  for (const [, hash] of deps.resultRefs) key += blobMark(extras.blobs?.get(hash))
  for (const id of deps.fullCalls) key += fullMark(extras.fullOutputs?.get(id))
  return key
}

function blobMark(body: BlobBody | undefined): string {
  if (!body) return '-'
  return 'failed' in body ? 'f' : 'text' in body ? 't' : 'b'
}

function fullMark(output: FullOutput | undefined): string {
  if (!output) return '-'
  return 'cleared' in output ? 'c' : 't'
}

function depsOf(message: FoldedMessage): Deps {
  const hit = depsCache.get(message)
  if (hit) return hit
  const textRefs: Ref[] = []
  const resultRefs: Array<readonly [string, string]> = []
  const fullCalls: string[] = []
  if (message.role === 'user') {
    const ref = refOf(message.content)
    if (ref) textRefs.push(ref)
  } else {
    for (const part of message.parts) {
      if (part.kind === 'text' || part.kind === 'reasoning') {
        const ref = refOf(part.content)
        if (ref) textRefs.push(ref)
      } else if (part.kind === 'tool' && part.result) {
        const ref = shownRefOf(part.result)
        if (ref) resultRefs.push([part.id, ref.hash])
        else if ('fullBytes' in part.result && part.result.fullBytes !== undefined) fullCalls.push(part.id)
      }
    }
  }
  const deps = textRefs.length + resultRefs.length + fullCalls.length === 0 ? NO_DEPS : { textRefs, resultRefs, fullCalls }
  depsCache.set(message, deps)
  return deps
}

function asksOf(permissions: readonly FoldedPermission[]): Asks {
  if (permissions.length === 0) return NO_ASKS
  const hit = askCache.get(permissions)
  if (hit) return hit
  const waiting = new Set<string>()
  const aborted = new Set<string>()
  for (const permission of permissions) {
    if (permission.toolCallId === null) continue
    if (permission.decision === null) waiting.add(permission.toolCallId)
    else if (permission.by === 'aborted') aborted.add(permission.toolCallId)
  }
  const asks = { waiting, aborted }
  askCache.set(permissions, asks)
  return asks
}

const SESSION_SOURCE = 'session:'
const EXTENSION_SOURCE = 'ext:'
const WECHAT_SOURCE = 'ext:wechat'
const WRITERS: Readonly<Record<string, ProjectedWriter | null>> = {
  task: { kind: 'task' },
  'ext:timer': { kind: 'timer' },
  'ext:threads': { kind: 'parent' },
  [WECHAT_SOURCE]: null,
  [RUN_RESUME_SOURCE]: null,
}

function writerOf(source: string): ProjectedWriter | null {
  const known = WRITERS[source]
  if (known !== undefined) return known
  if (source.startsWith(SESSION_SOURCE)) return { kind: 'session', id: source.slice(SESSION_SOURCE.length) }
  return source.startsWith(EXTENSION_SOURCE) ? { kind: 'extension', id: source.slice(EXTENSION_SOURCE.length) } : null
}

function projectUser(message: FoldedUserMessage, extras: ViewExtras): ProjectedMessage {
  const writtenBy = writerOf(message.source)
  return {
    id: message.id,
    role: 'user',
    content: textOf(message.content, extras),
    timestamp: message.time,
    eventSeq: message.seq,
    ...(writtenBy === null ? {} : { writtenBy }),
    ...(message.source === WECHAT_SOURCE ? { onWechat: true } : {}),
    ...(message.attachments.length > 0 ? { attachments: message.attachments.map((attachment, index) => attachmentOf(message.id, attachment, index)) } : {}),
  }
}

function attachmentOf(messageId: string, attachment: FoldedUserMessage['attachments'][number], index: number): Record<string, unknown> {
  return {
    id: `${messageId}:attachment:${index}`,
    fileName: attachment.name,
    filePath: attachment.path,
    mimeType: attachment.mime,
    size: attachment.bytes,
    slot: { messageId, index },
  }
}

interface AssistantShape {
  readonly id: string
  readonly parts: readonly FoldedPart[]
  readonly last: boolean
  readonly time: number
  readonly first: boolean
}

function projectAssistant(message: FoldedAssistantMessage, live: readonly LivePart[], asks: Asks, extras: ViewExtras, shape?: AssistantShape): ProjectedMessage {
  const { id, parts, last, time, first } = shape ?? { id: message.id, parts: message.parts, last: true, time: message.time, first: true }
  const running = message.status === 'streaming' && last
  const contentParts: ContentPart[] = []
  const toolCalls: ToolCall[] = []
  const steps: Step[] = []
  const settledTools = new Set<string>()
  let text = ''
  let ranRequest: number | null = null
  let extraTurns = 0
  const turnOf = (requestIndex: number): number => {
    if (ranRequest === requestIndex) extraTurns += 1
    ranRequest = null
    return requestIndex + extraTurns
  }

  for (const part of parts) {
    if (part.kind === 'tool') {
      if (part.ranBy !== undefined) ranRequest = part.requestIndex
      const { call, step } = projectTool(part, message, asks, extras, part.requestIndex + extraTurns)
      settledTools.add(part.id)
      toolCalls.push(call)
      steps.push(step)
      continue
    }
    const piece = settledPart(part, extras, turnOf(part.requestIndex))
    if (!piece) continue
    contentParts.push(piece)
    if (piece.type === 'text') text += piece.content
  }

  for (const part of live) {
    if (part.kind === 'text' || part.kind === 'reasoning') {
      contentParts.push({ type: part.kind, content: part.text, turnIndex: turnOf(part.requestIndex) })
      if (part.kind === 'text') text += part.text
    } else if (part.kind === 'tool_input' && part.tool && !settledTools.has(part.tool.id)) {
      const call: ToolCall = {
        id: part.tool.id,
        toolId: part.tool.name,
        toolName: part.tool.name,
        arguments: {},
        status: 'input-streaming',
        timestamp: message.time,
        streamingArgs: part.text,
        ...(part.at !== undefined ? { liveAt: part.at } : {}),
      }
      toolCalls.push(call)
      steps.push(stepOf(call, part.requestIndex + extraTurns, 'running'))
    }
  }

  const error = !last
    ? undefined
    : message.status === 'failed'
      ? (message.error?.message ?? message.status)
      : message.status === 'rejected'
        ? (message.rejectedReason ?? message.status)
        : undefined

  return {
    id,
    role: 'assistant',
    content: text,
    timestamp: time,
    ...(first ? { eventSeq: message.seq } : {}),
    provider: message.providerId,
    model: message.modelId,
    ...(contentParts.length > 0 ? { contentParts } : {}),
    ...(toolCalls.length > 0 ? { toolCalls, steps } : {}),
    ...(running ? { isStreaming: true as const } : {}),
    ...(error !== undefined ? { errorDetails: error, failedRun: failedRunOf(message, error) } : {}),
    ...(last ? { ...stopOf(message), ...extensionMarksOf(message) } : {}),
  }
}

function failedRunOf(message: FoldedAssistantMessage, error: string): ProjectedFailedRun {
  const fault = runFaultOf({ message: error, name: message.error?.name, providerId: message.providerId, at: message.error?.time ?? message.time })
  return { runId: message.id, fault: message.status === 'rejected' && fault.kind === 'other' ? { ...fault, kind: 'refused' } : fault }
}

function extensionMarksOf({ modelId, modelSwap, withoutExtensions = [] }: FoldedAssistantMessage): { extensionMarks?: ProjectedExtensionMarks } {
  if (modelSwap === undefined && withoutExtensions.length === 0) return {}
  return { extensionMarks: { ...(modelSwap === undefined ? {} : { modelSwap: { model: modelId, by: modelSwap.by, instead: modelSwap.instead.modelId } }), inactive: withoutExtensions } }
}

function stopOf(message: FoldedAssistantMessage): { stop?: ProjectedMessageStop } {
  if (message.status !== 'completed' || message.finish !== 'length') return {}
  return {
    stop: {
      kind: 'output-limit',
      reason: 'length',
      ...(message.usage ? { outputTokens: message.usage.outputTokens } : {}),
      ...(message.usage?.reasoningTokens !== undefined ? { reasoningTokens: message.usage.reasoningTokens } : {}),
    },
  }
}

function settledPart(part: FoldedPart, extras: ViewExtras, turnIndex: number): ContentPart | undefined {
  if (part.kind === 'text' || part.kind === 'reasoning') {
    return { type: part.kind, content: textOf(part.content, extras), turnIndex }
  }
  if (part.kind === 'image') {
    const ref = refOf(part.content)
    return ref ? { type: 'image', blob: { hash: ref.hash, bytes: ref.bytes, ...(ref.mime ? { mime: ref.mime } : {}) }, turnIndex } : undefined
  }
  return undefined
}


type CallStatus = ToolCall['status']
type StepStatus = Step['status']

function toolStatus(part: ToolPart, message: FoldedAssistantMessage, asks: Asks): { call: CallStatus; step: StepStatus; rejected?: true } {
  if (part.status === 'pending') {
    if (message.status !== 'streaming') return { call: 'cancelled', step: 'cancelled' }
    return asks.waiting.has(part.id) ? { call: 'pending', step: 'awaiting-confirmation' } : { call: 'executing', step: 'running' }
  }
  if (part.ok !== false) return { call: 'completed', step: 'completed' }
  if (part.decision === 'deny' && asks.aborted.has(part.id)) return { call: 'cancelled', step: 'cancelled' }
  if (part.decision === undefined && message.status === 'aborted') return { call: 'cancelled', step: 'cancelled' }
  if (part.decision === 'deny') return { call: 'failed', step: 'failed', rejected: true }
  return { call: 'failed', step: 'failed' }
}

function projectTool(part: ToolPart, message: FoldedAssistantMessage, asks: Asks, extras: ViewExtras, turnIndex: number): { call: ToolCall; step: Step } {
  const status = toolStatus(part, message, asks)
  const tail = status.call === 'executing' ? extras.tails?.get(part.id) : undefined
  const key = `${status.call}|${status.step}|${tail?.seq ?? ''}|${turnIndex}|${resultMark(part, extras)}`
  const hit = toolCache.get(part)
  if (hit && hit.key === key) return hit
  const result = part.status === 'done' && part.result ? part.result : undefined
  const body = result ? resultTextOf(part.id, result, extras) : undefined
  const call: ToolCall = {
    id: part.id,
    toolId: part.toolId,
    toolName: part.toolId,
    ...(part.ranBy === undefined ? {} : { ranBy: part.ranBy }),
    arguments: argumentsOf(part.args),
    status: status.call,
    timestamp: part.startedAt,
    startTime: part.startedAt,
    ...(part.endedAt !== undefined ? { endTime: part.endedAt, ...(part.ranBy === undefined ? { durationMs: Math.max(0, part.endedAt - part.startedAt) } : {}) } : {}),
    ...(status.step === 'awaiting-confirmation' ? { requiresConfirmation: true } : part.status === 'done' ? { requiresConfirmation: false } : {}),
    ...(result && status.call === 'completed' ? { result: shapedResult(part, result, extras) } : {}),
    ...(body !== undefined && status.call !== 'completed' ? { error: body } : {}),
    ...(status.rejected && body !== undefined ? { rejected: true as const, rejectionReason: body } : {}),
    ...(tail ? { progress: { outputTail: tail.outputTail }, liveAt: tail.at } : {}),
  }
  const projected = { key, call, step: stepOf(call, turnIndex, status.step) }
  toolCache.set(part, projected)
  return projected
}

function stepOf(call: ToolCall, turnIndex: number, status: StepStatus): Step {
  return {
    id: call.id,
    type: 'tool-call',
    title: call.toolName,
    status,
    timestamp: call.timestamp,
    turnIndex,
    toolCallId: call.id,
    toolCall: call,
    ...(call.error !== undefined && status !== 'completed' ? { error: call.error } : {}),
    ...(call.rejected ? { rejected: true as const } : {}),
  }
}

function argumentsOf(args: unknown): Record<string, unknown> {
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) return args as Record<string, unknown>
  return args === undefined ? {} : { value: args }
}

function resultMark(part: ToolPart, extras: ViewExtras): string {
  if (!part.result) return ''
  const ref = shownRefOf(part.result)
  if (ref) return blobMark(extras.blobs?.get(ref.hash))
  return 'fullBytes' in part.result && part.result.fullBytes !== undefined ? fullMark(extras.fullOutputs?.get(part.id)) : ''
}

function shapedResult(part: ToolPart, result: ToolResult, extras: ViewExtras): unknown {
  const ref = shownRefOf(result)
  if (ref) {
    const body = extras.blobs?.get(ref.hash)
    if (body && 'text' in body) return withFacts(part, body.text)
    if (body && 'base64' in body && body.mime?.startsWith('image/')) {
      const said = 'text' in result && typeof result.text === 'string' && result.text !== '' ? [{ type: 'text', text: result.text }] : []
      return { content: [...said, { type: 'image', data: body.base64, mimeType: body.mime }] }
    }
    return deferredResult(part.id, ref.bytes, ref.hash)
  }
  if (!('text' in result)) return undefined
  const text = typeof result.text === 'string' ? result.text : ''
  if (result.fullBytes === undefined) return withFacts(part, text)
  const full = extras.fullOutputs?.get(part.id)
  if (full && 'text' in full) return withFacts(part, full.text)
  if (full) return withFacts(part, `${text}\n\n${t('chat.tool.nextFullOutputCleared')}`)
  const facts = factsOf(part, text)
  return {
    ...deferredResult(part.id, result.fullBytes, `toolOutput:${part.id}`, text.slice(0, RESULT_PREVIEW_CHARS)),
    ...(facts ? { metadata: facts } : {}),
  }
}

function factsOf(part: ToolPart, text: string): Record<string, unknown> | undefined {
  return part.ranBy === undefined ? RESULT_FACTS[part.toolId]?.(text) : undefined
}

function withFacts(part: ToolPart, text: string): { output: string; metadata?: Record<string, unknown> } {
  const facts = factsOf(part, text)
  return facts ? { output: text, metadata: facts } : { output: text }
}

function deferredResult(toolCallId: string, bytes: number, hash: string, preview?: string): ChatToolResultRef {
  return { '@toolResult': { toolCallId, slot: 'result', bytes, hash, ...(preview ? { preview } : {}) } }
}

function resultTextOf(id: string, result: ToolResult, extras: ViewExtras): string | undefined {
  const ref = resultRefOf(result)
  if (ref) {
    const body = extras.blobs?.get(ref.hash)
    return body && 'text' in body ? body.text : t('chat.nextBlobPending', { size: formatBytes(ref.bytes) })
  }
  if (!('text' in result)) return undefined
  const full = result.fullBytes !== undefined ? extras.fullOutputs?.get(id) : undefined
  if (full && 'text' in full) return full.text
  return typeof result.text === 'string' ? result.text : undefined
}

/** 卡上画的那张图:结果本身是图就画它,否则画附图里的最后一张(电脑操控一次 bash 里走了几步时,最后一张是最新的界面)。 */
export function shownRefOf(result: ToolResult): Ref | undefined {
  return resultRefOf(result) ?? ('text' in result ? result.media?.findLast(({ ref }) => ref.mime?.startsWith('image/'))?.ref : undefined)
}

function resultRefOf(result: ToolResult): Ref | undefined {
  if ('ref' in result) return isRef(result.ref) ? result.ref : undefined
  return typeof result.text === 'string' ? undefined : refOf(result.text)
}


function textOf(content: Inline | Ref, extras: ViewExtras): string {
  if (typeof content === 'string') return content
  const ref = refOf(content)
  if (!ref) return ''
  const body = extras.blobs?.get(ref.hash)
  if (body && 'text' in body) return body.text
  return t(body && 'failed' in body ? 'chat.nextBlobFailed' : 'chat.nextBlobPending', { size: formatBytes(ref.bytes) })
}

function refOf(content: Inline | Ref): Ref | undefined {
  if (typeof content === 'string') return undefined
  if (isRef(content)) return content
  return content.ref
}

function groupLiveByRun(live: Iterable<LivePart>): Map<string, LivePart[]> {
  const byRun = new Map<string, LivePart[]>()
  for (const part of live) {
    const list = byRun.get(part.runId)
    if (list) list.push(part)
    else byRun.set(part.runId, [part])
  }
  for (const list of byRun.values()) list.sort((a, b) => a.requestIndex - b.requestIndex || a.partIndex - b.partIndex)
  return byRun
}
