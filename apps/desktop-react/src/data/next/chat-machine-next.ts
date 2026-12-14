import type { ContractClient } from '@onething/client-next/client-next-client'
import { modelCompareContract, type ModelCompareContract } from '@onething/contract/model-compare'
import { modelsContract, type ModelsContract } from '@onething/contract/models'
import { sessionContract, type PermissionCard, type SessionContract } from '@onething/contract/session'
import { taskContract, type TaskContract } from '@onething/contract/task'
import { fold as foldRecord, type FoldedPart, type FoldedSession, type FoldedUserMessage } from '@onething/contract/session-fold'
import { onChain } from '@onething/contract/session-branch'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import type { SessionPage } from '@onething/contract/session-turns'
import type { Ref } from '@onething/contract/shapes'
import type { PermissionResponse } from '@shared/ipc/permissions'
import { createStore } from 'zustand/vanilla'
import { t, type MessageKey } from '../../i18n'
import { notify } from '../../services/notify'
import { backendHas } from '../../platform/backend-capabilities'
import { filePathOf } from '../../platform/host'
import { selectEngineBusy, type ChatRegistryHooks, type ChatSource, type ChatSourceState } from '../chat-backend'
import { reconcileOverlay, userMessageIds, type PendingSend } from '../chat-fold'
import { fileMimeType, readBase64 } from '../file-attachments'
import { markFirstScreenLanded, markFirstScreenPending } from '../first-screen'
import { messageOf } from '../kernel'
import { pageResultKey, type PageResultReference } from '../page-results'
import { NO_PERMISSION_ASKS, type PermissionAsk } from '../permission-ask'
import { readSessionBranch, saveSessionBranch } from '../session-view-state'
import { foldedView, type BlobBody, type FullOutput, type LivePart } from './folded-view'
import { LiveParts } from './live-parts'
import { cursorOf, derivedCursor, latestBranchAmong, mergeOlderPage, withOlder, type PageCursor } from './session-pages'
import { nextDecisionOf, permissionLane, respondFailureText, waitingPermissions } from './permission-lane'
import {
  needsModelInputs,
  outgoingAttachments,
  refusedByModel,
  sendFailureText,
  type AttachmentIo,
  type ModelInputs,
  type OutgoingAttachment,
} from './attachments-next'
import { ToolTails, toolOutputOf } from './tool-tails'
import { nextApi } from './next-connection'

export interface NextChatMachine extends ChatSource {
  handleRecord: (record: SealedSessionRecord) => void
  handleChunk: (payload: unknown) => void
  handleToolOutput: (payload: unknown) => void
  handleReconnect: () => Promise<void>
  deferCatchUp: () => boolean
  runDeferredCatchUp: () => Promise<void>
}

export interface NextChatMachineDeps {
  readonly api?: () => Promise<ContractClient<SessionContract>>
  readonly models?: () => Promise<ContractClient<ModelsContract>>
  readonly tasks?: () => Promise<ContractClient<TaskContract>>
  readonly compare?: () => Promise<ContractClient<ModelCompareContract>>
  readonly attachmentIo?: AttachmentIo
  readonly raf?: (run: () => void) => void
  readonly now?: () => number
}

export const NEXT_ABORT_SETTLE_MS = 3000

export const NEXT_RETRY_SETTLE_MS = 3000

export const NEXT_EDIT_BRANCH_WAIT_MS = 2000

export const NEXT_PAGE_LIMIT = 24

export const NEXT_PAGE_HUNT_LIMIT = 8

const PENDING_RECORD_CAP = 1024

const CHUNK_BACKLOG_CAP = 1024

const NO_TOOL_RESULT_FETCHES: Readonly<Record<string, 'loading' | 'failed'>> = Object.freeze({})

const defaultRaf: (run: () => void) => void =
  typeof requestAnimationFrame === 'function'
    ? (run) => void requestAnimationFrame(() => run())
    : (run) => void setTimeout(run, 16)

const CHUNK_KINDS = new Set(['text', 'reasoning', 'image', 'tool_input'])

type ChunkFrame = LivePart & { sessionId: string }

function chunkOf(payload: unknown, at: number): ChunkFrame | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const p = payload as Record<string, unknown>
  if (typeof p.sessionId !== 'string' || typeof p.runId !== 'string') return undefined
  if (typeof p.requestIndex !== 'number' || typeof p.partIndex !== 'number' || typeof p.seq !== 'number') return undefined
  if (typeof p.kind !== 'string' || !CHUNK_KINDS.has(p.kind) || typeof p.text !== 'string') return undefined
  const tool = p.tool as { id?: unknown; name?: unknown } | undefined
  return {
    sessionId: p.sessionId,
    runId: p.runId,
    requestIndex: p.requestIndex,
    partIndex: p.partIndex,
    kind: p.kind as LivePart['kind'],
    text: p.text,
    seq: p.seq,
    at,
    ...(tool && typeof tool.id === 'string' && typeof tool.name === 'string' ? { tool: { id: tool.id, name: tool.name } } : {}),
  }
}

function streamingBranches(fold: FoldedSession): string[] {
  const branches = new Set<string>()
  for (const message of fold.messages) {
    if (message.role === 'assistant' && message.status === 'streaming' && !message.deleted) branches.add(message.branchId)
  }
  return [...branches].sort((a, b) => Number(b === ROOT_BRANCH_ID) - Number(a === ROOT_BRANCH_ID))
}

export function createNextChatMachine(
  sessionId: string,
  registry: ChatRegistryHooks,
  deps: NextChatMachineDeps = {},
): NextChatMachine {
  const api = deps.api ?? (() => nextApi(sessionContract))
  const tasksApi = deps.tasks ?? (() => nextApi(taskContract))
  const modelsApi = deps.models ?? (() => nextApi(modelsContract))
  const compareApi = deps.compare ?? (() => nextApi(modelCompareContract))
  const attachmentIo: AttachmentIo = deps.attachmentIo ?? { pathOf: filePathOf, mimeOf: fileMimeType, readBase64 }
  const raf = deps.raf ?? defaultRaf
  const now = deps.now ?? Date.now


  let fold: FoldedSession | undefined
  let cursor: PageCursor | undefined
  let knownAtPage: ReadonlySet<string> = new Set()
  let olderInFlight: Promise<boolean> | undefined
  let branchWanted: string | undefined
  let branchLoading: string | undefined
  let ledgerBusy = false
  let askBusy = false
  let needLedger = false
  let wantInFlight = false
  let deferred = false
  let pending: SealedSessionRecord[] = []
  let backlog: ChunkFrame[] = []
  let idleWaiters: Array<() => void> = []
  const live = new LiveParts()
  const tails = new ToolTails()
  const blobBodies = new Map<string, BlobBody>()
  const fullOutputs = new Map<string, FullOutput>()
  let blobQueue: Ref[] = []
  const blobQueued = new Set<string>()
  let blobBusy = false
  let lastDelta: { messageId: string; at: number } | undefined
  let lastActivity: { messageId: string; at: number } | undefined
  let activeRunId: string | undefined
  let shownRuns: ReadonlySet<string> = new Set()
  const askCards = new Map<string, PermissionCard>()
  const askChecked = new Set<string>()
  let askCovering: ReadonlySet<string> | undefined
  let askWanted = false
  const answering = new Map<string, PermissionResponse>()
  let wantBranch: string | undefined
  let shownBranch: string | undefined
  let retrySending = false
  let retryTarget: { branchId: string; runId: string } | undefined
  let retryWatch: ReturnType<typeof setTimeout> | undefined
  const entryBranches = new Map<string, string>()
  const entryRefs = new Map<string, readonly { path: string }[]>()
  let forkPoints: ReadonlyMap<string, string | null> = new Map()
  const branchWaiters = new Map<string, Array<() => void>>()
  let openSeq = 0
  let opening: Promise<void> | undefined
  let pushScheduled = false
  let entrySeq = 0
  let abortWatch: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const nextEntryId = () => `out-${(entrySeq += 1)}`

  let internals: {
    load: () => Promise<void>
    onRecord: (record: SealedSessionRecord) => void
    onChunk: (payload: unknown) => void
    onToolOutput: (payload: unknown) => void
    onReconnect: () => Promise<void>
    defer: () => boolean
    runDeferred: () => Promise<void>
    fetchResult: (ref: PageResultReference) => void
    pageBack: () => Promise<boolean>
    tearDown: () => void
  } | undefined

  const store = createStore<ChatSourceState>()((set, get) => {
    function compose(): void {
      if (!fold || disposed) return
      const branchId = branchToShow(fold)
      const range = rangeOf(fold, branchId)
      const view = foldedView(fold, live.values(), { tails: tails.map, blobs: blobBodies, fullOutputs, branchId, ...(range ? { loaded: range } : {}) })
      noteShownBranch(fold, branchId)
      const retryLanded = retryTarget !== undefined && branchId === retryTarget.branchId && view.shownRuns.has(retryTarget.runId)
      if (retryLanded) {
        retryTarget = undefined
        clearRetryWatch()
      }
      const activeMessageId = view.activeMessageId
      activeRunId = view.activeRunId
      shownRuns = view.shownRuns
      forkPoints = view.forkPoints
      for (const [branchId, waiters] of branchWaiters) {
        if (!(branchId in fold.branches)) continue
        branchWaiters.delete(branchId)
        for (const wake of waiters) wake()
      }
      const prevNotices = get().ledgerNotices
      const permissions = laneNow()
      set({
        status: 'ready',
        error: undefined,
        messages: view.messages,
        activeMessageId,
        lastDeltaAt: activeRunId !== undefined && lastDelta?.messageId === activeRunId ? lastDelta.at : undefined,
        lastActivityAt: activeRunId !== undefined && lastActivity?.messageId === activeRunId ? lastActivity.at : undefined,
        overlay: reconcileOverlay(get().overlay, view.messages),
        ledgerNotices: prevNotices !== undefined && sameItems(prevNotices, view.ledgerNotices) ? prevNotices : view.ledgerNotices,
        permissions,
        retryHidden: fold.meta.channel !== undefined,
        hasMoreBefore: range?.hasMoreBefore ?? false,
        ...(retryLanded ? { retryPending: undefined } : {}),
      })
      if (view.missingBlobs.length > 0) wantBlobs(view.missingBlobs)
      pumpAsks()
    }

    function rangeOf(current: FoldedSession, branchId: string): PageCursor | undefined {
      return cursor ? derivedCursor(current, cursor, branchId, knownAtPage) : undefined
    }


    function branchToShow(current: FoldedSession): string {
      wantBranch ??= cursor?.branchId ?? ROOT_BRANCH_ID
      if (wantBranch in current.branches) {
        if (rangeOf(current, wantBranch)) return wantBranch
        if (branchWanted !== wantBranch && branchLoading !== wantBranch) {
          branchWanted = wantBranch
          queueMicrotask(pump)
        }
      }
      if (shownBranch !== undefined && shownBranch in current.branches && rangeOf(current, shownBranch)) return shownBranch
      return cursor?.branchId ?? ROOT_BRANCH_ID
    }

    function noteShownBranch(current: FoldedSession, branchId: string): void {
      if (branchId === shownBranch) return
      const first = shownBranch === undefined
      shownBranch = branchId
      if (!first || Object.keys(current.branches).length > 1) saveSessionBranch(sessionId, branchId)
    }

    function clearRetryWatch(): void {
      if (retryWatch) clearTimeout(retryWatch)
      retryWatch = undefined
    }

    function retryAnswered(clickedId: string, answer: { branchId: string; runId: string }): void {
      retryTarget = answer
      wantBranch = answer.branchId
      compose()
      if (!retryTarget) return
      set({ retryPending: { messageId: clickedId, at: now() } })
      clearRetryWatch()
      retryWatch = setTimeout(() => {
        retryWatch = undefined
        if (disposed || get().retryPending?.messageId !== clickedId) return
        retryTarget = undefined
        set({ retryPending: undefined })
        notify({ level: 'warn', source: 'chat.retry', title: t('notify.retryStuck'), body: t('notify.retryStuckHint') })
      }, NEXT_RETRY_SETTLE_MS)
    }

    function retryRefused(error: unknown): void {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'SESSION_RUNNING') {
        notify({ level: 'warn', source: 'chat.retry', title: t('notify.retryBusy') })
        return
      }
      if (code === 'CHANNEL_NO_BRANCH') {
        notify({ level: 'warn', source: 'chat.retry', title: t('chat.nextRetryChannel') })
        return
      }
      const failure = messageOf(error)
      notify({ level: 'error', source: 'chat.retry', title: t('notify.retryFailed'), body: failure, detail: failure })
    }


    function whenBranchFolded(branchId: string): Promise<void> {
      if (!fold || branchId in fold.branches) return Promise.resolve()
      return new Promise((resolve) => {
        const wake = (): void => {
          clearTimeout(timer)
          const rest = (branchWaiters.get(branchId) ?? []).filter((one) => one !== wake)
          if (rest.length > 0) branchWaiters.set(branchId, rest)
          else branchWaiters.delete(branchId)
          resolve()
        }
        const timer = setTimeout(wake, NEXT_EDIT_BRANCH_WAIT_MS)
        branchWaiters.set(branchId, [...(branchWaiters.get(branchId) ?? []), wake])
      })
    }

    async function forkPointOf(messageId: string): Promise<string | null | undefined> {
      for (let hunted = 0; ; hunted += 1) {
        if (forkPoints.has(messageId)) return forkPoints.get(messageId)
        if (hunted >= NEXT_PAGE_HUNT_LIMIT || disposed || !(await pageBack())) return undefined
      }
    }

    function turnSource(messageId: string, busyKey: MessageKey): FoldedUserMessage | undefined {
      if (!sessionId || !fold || disposed) return undefined
      if (get().retryHidden) return undefined
      if (selectEngineBusy(get())) {
        notify({ level: 'warn', source: 'chat.branch', title: t(busyKey) })
        return undefined
      }
      const source = fold.messages.find((message) => message.id === messageId)
      return source?.role === 'user' && !source.deleted ? source : undefined
    }

    function branchRefused(error: unknown, busyKey: MessageKey, failedKey: MessageKey): void {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'SESSION_RUNNING') {
        notify({ level: 'warn', source: 'chat.branch', title: t(busyKey) })
        return
      }
      if (code === 'CHANNEL_NO_BRANCH') {
        notify({ level: 'warn', source: 'chat.branch', title: t('chat.edit.channel') })
        return
      }
      const failure = messageOf(error)
      notify({ level: 'error', source: 'chat.branch', title: t(failedKey), body: failure, detail: failure })
    }

    async function editTurn(messageId: string, text: string): Promise<boolean> {
      const body = text.trim()
      const source = body ? turnSource(messageId, 'chat.edit.busy') : undefined
      if (!source) return false
      const fromMessageId = await forkPointOf(messageId)
      if (fromMessageId === undefined || disposed) return false
      let branchId: string
      try {
        branchId = (await (await api()).commands.branch({ sessionId, fromMessageId })).branchId
      } catch (error) {
        if (!disposed) branchRefused(error, 'chat.edit.busy', 'notify.editFailed')
        return false
      }
      await whenBranchFolded(branchId)
      if (disposed) return false
      wantBranch = branchId
      const refs = source.attachments.map((attachment) => ({ path: attachment.path }))
      const entry: PendingSend = {
        id: nextEntryId(),
        kind: 'pending',
        messageId: crypto.randomUUID(),
        text: body,
        attachments: refs.length,
        status: 'sending',
        seenUserIds: userMessageIds(get().messages),
      }
      entryBranches.set(entry.id, branchId)
      if (refs.length > 0) entryRefs.set(entry.id, refs)
      set((prev) => ({ overlay: [...prev.overlay, entry], sentTick: prev.sentTick + 1 }))
      compose()
      void dispatch(entry.id, body, entry.messageId)
      return true
    }

    async function compareTurn(messageId: string, models: readonly { providerId: string; modelId: string }[]): Promise<boolean> {
      const source = models.length >= 2 ? turnSource(messageId, 'chat.compare.busy') : undefined
      if (!source) return false
      const content = source.content
      const blob = typeof content === 'string' ? undefined : blobBodies.get(content.ref.hash)
      const prompt = typeof content === 'string' ? content : blob && 'text' in blob ? blob.text : ''
      if (!prompt.trim()) return false
      const fromMessageId = await forkPointOf(messageId)
      if (fromMessageId === undefined || disposed) return false
      try {
        await (await compareApi()).commands.start({ sessionId, prompt, models: models.map((model) => ({ providerId: model.providerId, modelId: model.modelId })), fromMessageId })
        return true
      } catch (error) {
        if (!disposed) branchRefused(error, 'chat.compare.busy', 'notify.compareFailed')
        return false
      }
    }

    function schedulePush(): void {
      if (pushScheduled) return
      pushScheduled = true
      raf(() => {
        pushScheduled = false
        if (disposed) return
        try {
          compose()
        } catch {
        }
      })
    }

    function markActivity(runId: string, delta: boolean): void {
      const at = now()
      if (delta) lastDelta = { messageId: runId, at }
      lastActivity = { messageId: runId, at }
    }


    function wantBlobs(refs: readonly Ref[]): void {
      for (const ref of refs) {
        if (blobBodies.has(ref.hash) || blobQueued.has(ref.hash)) continue
        blobQueued.add(ref.hash)
        blobQueue.push(ref)
      }
      if (!blobBusy && blobQueue.length > 0) {
        blobBusy = true
        setTimeout(() => void fetchNextBlob(), 0)
      }
    }

    async function fetchNextBlob(): Promise<void> {
      const ref = blobQueue.shift()
      if (!ref || disposed) {
        blobBusy = false
        return
      }
      const token = openSeq
      let body: BlobBody
      try {
        body = await readBlob(ref.hash)
      } catch {
        body = { failed: true }
      }
      if (token !== openSeq || disposed) return
      blobBodies.set(ref.hash, body)
      blobQueued.delete(ref.hash)
      schedulePush()
      if (blobQueue.length > 0) setTimeout(() => void fetchNextBlob(), 0)
      else blobBusy = false
    }

    async function readBlob(hash: string): Promise<BlobBody> {
      const client = await api()
      const got = await client.queries.blob({ sessionId, hash })
      return 'text' in got ? { text: got.text } : { base64: got.base64, mime: got.mime }
    }

    function markToolResult(key: string, state: 'loading' | 'failed' | undefined): void {
      const prev = get().toolResults
      if (state === undefined) {
        if (!(key in prev)) return
        const next = { ...prev }
        delete next[key]
        set({ toolResults: Object.keys(next).length === 0 ? NO_TOOL_RESULT_FETCHES : next })
        return
      }
      if (prev[key] !== state) set({ toolResults: { ...prev, [key]: state } })
    }

    function fetchResult(ref: PageResultReference): void {
      if (!sessionId || !fold || disposed) return
      const key = pageResultKey(ref)
      if (get().toolResults[key] === 'loading') return
      const part = toolPartOf(fold, ref.toolCallId)
      if (!part) {
        if (cursor?.hasMoreBefore) void huntCall(ref, key)
        return
      }
      const result = part.status === 'done' ? part.result : undefined
      if (!result) return
      const blobRef = 'ref' in result ? result.ref : typeof result.text === 'string' ? undefined : result.text.ref
      if (!blobRef && !('text' in result && result.fullBytes !== undefined)) return
      if (blobRef) {
        const held = blobBodies.get(blobRef.hash)
        if (held && !('failed' in held)) return
        blobBodies.delete(blobRef.hash)
      } else if (fullOutputs.has(ref.toolCallId)) {
        return
      }
      const token = openSeq
      markToolResult(key, 'loading')
      void (async () => {
        try {
          if (blobRef) {
            const body = await readBlob(blobRef.hash)
            if (token !== openSeq || disposed) return
            if ('base64' in body && !body.mime?.startsWith('image/')) {
              markToolResult(key, 'failed')
              return
            }
            blobBodies.set(blobRef.hash, body)
          } else {
            const client = await api()
            const got = await client.queries.toolOutput({ sessionId, callId: ref.toolCallId })
            if (token !== openSeq || disposed) return
            fullOutputs.set(ref.toolCallId, 'text' in got ? { text: got.text } : { cleared: true })
          }
          compose()
          markToolResult(key, undefined)
        } catch {
          if (token !== openSeq || disposed) return
          markToolResult(key, 'failed')
        }
      })()
    }


    function laneNow(): Readonly<Record<string, PermissionAsk>> {
      if (!fold) return NO_PERMISSION_ASKS
      for (const permission of fold.permissions) {
        if (permission.decision === null) continue
        askCards.delete(permission.requestId)
        askChecked.delete(permission.requestId)
        answering.delete(permission.requestId)
      }
      return permissionLane(fold.permissions, shownRuns, { cards: askCards, checked: askChecked, answering }, get().permissions)
    }

    function publishLane(): void {
      if (!fold || disposed) return
      const permissions = laneNow()
      if (permissions !== get().permissions) set({ permissions })
    }

    function pumpAsks(): void {
      if (!fold || disposed || deferred || askCovering !== undefined) return
      const waiting = waitingPermissions(fold.permissions)
      if (waiting.length === 0) {
        askWanted = false
        return
      }
      const unasked = waiting.some((p) => !askCards.has(p.requestId) && !askChecked.has(p.requestId))
      if (!askWanted && !unasked) return
      askWanted = false
      void lookUpAsks(new Set(waiting.map((p) => p.requestId)))
    }

    async function lookUpAsks(covering: ReadonlySet<string>): Promise<void> {
      const token = openSeq
      askCovering = covering
      try {
        const client = await api()
        const cards = await client.queries.pendingPermissions({ sessionId })
        if (token !== openSeq || disposed) return
        for (const card of cards) askCards.set(card.requestId, card)
      } catch {
      } finally {
        if (token === openSeq && !disposed) {
          for (const requestId of covering) askChecked.add(requestId)
          askCovering = undefined
          publishLane()
          pumpAsks()
        }
      }
    }


    function hold(record: SealedSessionRecord): void {
      pending.push(record)
      if (pending.length > PENDING_RECORD_CAP) pending.shift()
    }

    function foldIn(record: SealedSessionRecord): void {
      fold = foldRecord(fold!, record)
      live.retire(record)
      tails.retire(record)
      if (record.type === 'run/end') registry.announceRunEnded(sessionId)
      if (record.type.startsWith('permission/')) askWanted = true
    }

    function drainPending(): void {
      if (!fold || pending.length === 0) return
      const sorted = [...pending].sort((a, b) => a.seq - b.seq)
      const rest: SealedSessionRecord[] = []
      for (const record of sorted) {
        if (record.seq <= fold.lastSeq || record.seq === rest.at(-1)?.seq) continue
        if (rest.length === 0 && record.seq === fold.lastSeq + 1) foldIn(record)
        else rest.push(record)
      }
      pending = rest
    }

    function foldLedger(records: readonly SealedSessionRecord[]): boolean {
      for (const record of [...records].sort((a, b) => a.seq - b.seq)) {
        if (record.seq <= fold!.lastSeq) continue
        if (record.seq !== fold!.lastSeq + 1) return false
        foldIn(record)
      }
      return true
    }


    async function fetchPage(branchId: string, options: { readonly before?: string; readonly limit?: number } = {}): Promise<SessionPage> {
      const client = await api()
      return client.queries.page({
        sessionId,
        ...(branchId !== ROOT_BRANCH_ID ? { branchId } : {}),
        ...(options.before ? { before: options.before } : {}),
        limit: options.limit ?? NEXT_PAGE_LIMIT,
      })
    }

    function adoptPages(next: FoldedSession, nextCursor: PageCursor): 'ok' | 'gap' {
      fold = next
      cursor = nextCursor
      knownAtPage = new Set(Object.keys(next.branches))
      live.pruneAgainst(next)
      tails.pruneAgainst(next)
      drainPending()
      return pending.length > 0 ? 'gap' : 'ok'
    }

    async function fetchPages(token: number, branchId: string, cover?: string): Promise<{ fold: FoldedSession; cursor: PageCursor } | undefined> {
      const first = await fetchPage(branchId)
      if (token !== openSeq || disposed) return undefined
      let merged = first.fold
      let at = cursorOf(first)
      for (let hunted = 0; cover !== undefined && hunted < NEXT_PAGE_HUNT_LIMIT; hunted += 1) {
        if (merged.messages.some((m) => m.id === cover) || !at.hasMoreBefore || !at.before) break
        const older = await fetchPage(at.branchId, { before: at.before })
        if (token !== openSeq || disposed) return undefined
        merged = mergeOlderPage(merged, older.fold)
        at = withOlder(at, older)
      }
      return { fold: merged, cursor: at }
    }

    async function openingPage(token: number): Promise<SessionPage | undefined> {
      const remembered = readSessionBranch(sessionId)
      if (remembered !== undefined && remembered !== ROOT_BRANCH_ID) {
        try {
          const page = await fetchPage(remembered)
          return token === openSeq && !disposed ? page : undefined
        } catch (error) {
          if ((error as { code?: unknown } | null)?.code !== 'BRANCH_NOT_FOUND') throw error
        }
      }
      const root = await fetchPage(ROOT_BRANCH_ID)
      if (token !== openSeq || disposed) return undefined
      const others = Object.keys(root.fold.branches).filter((id) => id !== ROOT_BRANCH_ID)
      if (remembered !== undefined || others.length === 0) return root
      const probes = [root]
      for (const branchId of others) {
        probes.push(await fetchPage(branchId, { limit: 1 }))
        if (token !== openSeq || disposed) return undefined
      }
      const latest = latestBranchAmong(probes, ROOT_BRANCH_ID)
      if (latest === ROOT_BRANCH_ID) return root
      const page = await fetchPage(latest)
      return token === openSeq && !disposed ? page : undefined
    }

    function oldestHeld(): string | undefined {
      if (!fold || !cursor) return undefined
      const onBranch = onChain(cursor.chain)
      return fold.messages.find((message) => !message.deleted && onBranch(message))?.id
    }

    function pageBack(): Promise<boolean> {
      if (olderInFlight) return olderInFlight
      const at = cursor
      if (!fold || disposed || !at?.hasMoreBefore || !at.before) return Promise.resolve(false)
      const before = at.before
      const token = openSeq
      set({ loadingOlder: true })
      olderInFlight = (async () => {
        try {
          const page = await fetchPage(at.branchId, { before })
          if (token !== openSeq || disposed || !fold || cursor !== at) return false
          fold = mergeOlderPage(fold, page.fold)
          cursor = withOlder(at, page)
          set((prev) => ({ olderTick: prev.olderTick + 1 }))
          compose()
          return true
        } catch {
          return false
        } finally {
          if (token === openSeq && !disposed) {
            olderInFlight = undefined
            set({ loadingOlder: false })
          }
        }
      })()
      return olderInFlight
    }

    async function huntCall(ref: PageResultReference, key: string): Promise<void> {
      const token = openSeq
      markToolResult(key, 'loading')
      while (token === openSeq && !disposed && fold && !toolPartOf(fold, ref.toolCallId) && cursor?.hasMoreBefore) {
        if (!(await pageBack())) break
      }
      if (token !== openSeq || disposed) return
      markToolResult(key, undefined)
      if (fold && toolPartOf(fold, ref.toolCallId)) fetchResult(ref)
      else markToolResult(key, 'failed')
    }

    async function loadBranchPage(branchId: string): Promise<void> {
      const token = openSeq
      ledgerBusy = true
      try {
        const page = await fetchPage(branchId)
        if (token !== openSeq || disposed) return
        const outcome = adoptPages(page.fold, cursorOf(page))
        if (outcome === 'gap') needLedger = true
        if (streamingBranches(fold!).length > 0) wantInFlight = true
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        if (wantBranch === branchId) wantBranch = shownBranch
        const failure = messageOf(error)
        notify({ level: 'warn', source: 'chat.branch', title: t('chat.branch.loadFailed'), body: failure, detail: failure })
      } finally {
        if (token === openSeq && !disposed) {
          branchLoading = undefined
          ledgerBusy = false
          pump()
        }
      }
    }

    async function firstFold(): Promise<void> {
      const token = openSeq
      ledgerBusy = true
      try {
        const page = await openingPage(token)
        if (!page) return
        const outcome = adoptPages(page.fold, cursorOf(page))
        if (outcome === 'gap') needLedger = true
        wantBranch = page.branchId
        if (streamingBranches(fold!).length > 0) wantInFlight = true
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        set({ status: 'error', error: messageOf(error) })
      } finally {
        if (token === openSeq && !disposed) {
          ledgerBusy = false
          pump()
        }
      }
    }

    async function catchUpLedger(): Promise<void> {
      const token = openSeq
      ledgerBusy = true
      const base = fold!.lastSeq
      try {
        const client = await api()
        const { records } = await client.queries.ledger({ sessionId, after: base })
        if (token !== openSeq || disposed || !fold) return
        const connected = foldLedger(records)
        drainPending()
        if (connected && (pending.length === 0 || fold.lastSeq > base)) {
          if (pending.length > 0) needLedger = true
          compose()
          return
        }
        const refetched = await fetchPages(token, cursor?.branchId ?? ROOT_BRANCH_ID, oldestHeld())
        if (!refetched) return
        const outcome = adoptPages(refetched.fold, refetched.cursor)
        if (outcome === 'gap') pending = []
        if (streamingBranches(fold!).length > 0) wantInFlight = true
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        set({ status: 'error', error: messageOf(error) })
      } finally {
        if (token === openSeq && !disposed) {
          ledgerBusy = false
          pump()
        }
      }
    }


    function takeChunk(frame: ChunkFrame, listed: ReadonlySet<string> | undefined): void {
      const verdict = live.chunk(frame)
      if (verdict === 'applied') {
        markActivity(frame.runId, frame.kind === 'text' || frame.kind === 'reasoning')
        schedulePush()
        return
      }
      if (verdict !== 'gap' || listed) return
      stash(frame)
      wantInFlight = true
      pump()
    }

    function stash(frame: ChunkFrame): void {
      backlog.push(frame)
      if (backlog.length > CHUNK_BACKLOG_CAP) backlog.shift()
    }

    async function askInFlight(): Promise<void> {
      const token = openSeq
      askBusy = true
      const listed = new Set<string>()
      const branches = streamingBranches(fold!)
      try {
        const client = await api()
        for (const branchId of branches) {
          const answer = await client.queries.inFlight({ sessionId, branchId })
          if (token !== openSeq || disposed) return
          for (const key of live.adopt(answer)) {
            listed.add(key)
            const part = live.get(key)
            if (part) markActivity(part.runId, part.kind === 'text' || part.kind === 'reasoning')
          }
        }
      } catch {
      } finally {
        if (token === openSeq && !disposed) {
          askBusy = false
          const frames = backlog
          backlog = []
          for (const frame of frames) takeChunk(frame, listed)
          schedulePush()
          pump()
        }
      }
    }

    function pump(): void {
      if (disposed) {
        settleIdle()
        return
      }
      if (fold && !deferred && !ledgerBusy && !askBusy) {
        if (branchWanted !== undefined) {
          const target = branchWanted
          branchWanted = undefined
          branchLoading = target
          void loadBranchPage(target)
          return
        }
        if (needLedger) {
          needLedger = false
          void catchUpLedger()
          return
        }
        if (wantInFlight) {
          wantInFlight = false
          void askInFlight()
          return
        }
      }
      settleIdle()
    }

    function isIdle(): boolean {
      if (disposed) return true
      if (ledgerBusy || askBusy) return false
      return !fold || deferred || (!needLedger && !wantInFlight && branchWanted === undefined)
    }

    function settleIdle(): void {
      if (!isIdle() || idleWaiters.length === 0) return
      const waiters = idleWaiters
      idleWaiters = []
      for (const wake of waiters) wake()
    }

    function whenIdle(): Promise<void> {
      if (isIdle()) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    }


    async function runLoad(): Promise<void> {
      if (disposed) return
      if (!sessionId) {
        if (get().status === 'idle' && get().messages.length === 0) return
        set({ status: 'idle', error: undefined, messages: [], activeMessageId: undefined, lastDeltaAt: undefined, lastActivityAt: undefined })
        return
      }
      if (fold) {
        if (deferred) {
          deferred = false
          pump()
        }
        return
      }
      const token = openSeq
      if (get().messages.length === 0) set({ status: 'loading', error: undefined })
      await registry.ensureSubscribed()
      if (token !== openSeq || disposed) return
      await firstFold()
    }

    function load(): Promise<void> {
      if (opening) return opening
      markFirstScreenPending(sessionId)
      const started = runLoad()
      opening = started
      void started.finally(() => {
        if (opening === started) opening = undefined
        markFirstScreenLanded(sessionId)
      })
      return started
    }


    function onRecord(record: SealedSessionRecord): void {
      if (disposed) return
      if (!fold) {
        if (opening || ledgerBusy) hold(record)
        return
      }
      if (ledgerBusy) {
        hold(record)
        return
      }
      if (record.seq <= fold.lastSeq) return
      if (record.seq !== fold.lastSeq + 1) {
        hold(record)
        needLedger = true
        pump()
        return
      }
      foldIn(record)
      drainPending()
      schedulePush()
    }

    function onChunk(payload: unknown): void {
      if (disposed) return
      const frame = chunkOf(payload, now())
      if (!frame || frame.sessionId !== sessionId) return
      if (askBusy) {
        stash(frame)
        return
      }
      takeChunk(frame, undefined)
    }

    function onToolOutput(payload: unknown): void {
      if (disposed) return
      const frame = toolOutputOf(payload)
      if (!frame || frame.sessionId !== sessionId) return
      if (!tails.push(frame, now())) return
      markActivity(frame.runId, false)
      schedulePush()
    }

    function onReconnect(): Promise<void> {
      if (disposed || (!fold && !opening)) return Promise.resolve()
      needLedger = true
      wantInFlight = true
      askWanted = true
      deferred = false
      pump()
      return opening ? opening.then(whenIdle) : whenIdle()
    }

    function defer(): boolean {
      if (disposed || (!fold && !opening)) return false
      needLedger = true
      wantInFlight = true
      askWanted = true
      if (!fold || ledgerBusy || askBusy) return false
      deferred = true
      return true
    }

    function runDeferred(): Promise<void> {
      if (disposed || !deferred) return whenIdle()
      deferred = false
      pump()
      return whenIdle()
    }

    async function dispatch(entryId: string, text: string, messageId: string | undefined, segments?: PendingSend['segments'], files?: readonly File[]): Promise<void> {
      const branchId = entryBranches.get(entryId) ?? shownBranch ?? ROOT_BRANCH_ID
      try {
        const client = await api()
        const attachments = await outgoingAttachments(segments, files, attachmentIo)
        const refused = needsModelInputs(attachments) ? await refusedForModel(client, attachments) : undefined
        if (refused) {
          failEntry(entryId, t('chat.nextAttachmentRefused', { name: refused.name }))
          return
        }
        const inputs = [...attachments.map((attachment) => attachment.input), ...(entryRefs.get(entryId) ?? [])]
        await client.commands.send({
          sessionId,
          text,
          ...(messageId ? { messageId } : {}),
          ...(branchId !== ROOT_BRANCH_ID ? { branchId } : {}),
          ...(inputs.length > 0 ? { attachments: inputs } : {}),
        })
      } catch (error) {
        failEntry(entryId, sendFailureText(error))
      }
    }

    async function refusedForModel(client: ContractClient<SessionContract>, attachments: readonly OutgoingAttachment[]): Promise<OutgoingAttachment | undefined> {
      let inputs: ModelInputs | undefined
      try {
        const { row, settings } = await (await tasksApi()).queries.describe({ id: sessionId })
        const list = await (await modelsApi()).queries.list({ providerId: settings?.providerId, spaceId: row.spaceId })
        inputs = list.models.find((model) => model.providerId === settings?.providerId && model.id === settings.modelId)?.inputs
      } catch {
        inputs = undefined
      }
      return inputs ? refusedByModel(attachments, inputs) : undefined
    }

    function failEntry(entryId: string, error: string): void {
      if (disposed) return
      set((prev) => ({
        overlay: prev.overlay.map((entry) =>
          entry.kind === 'pending' && entry.id === entryId ? { ...entry, status: 'failed' as const, error } : entry,
        ),
      }))
      notify({ level: 'error', source: 'chat.send', title: t('notify.sendFailed'), body: error, detail: error })
    }

    function tearDown(): void {
      if (disposed) return
      disposed = true
      if (abortWatch) clearTimeout(abortWatch)
      abortWatch = undefined
      openSeq += 1
      opening = undefined
      fold = undefined
      cursor = undefined
      knownAtPage = new Set()
      olderInFlight = undefined
      branchWanted = undefined
      branchLoading = undefined
      ledgerBusy = false
      askBusy = false
      needLedger = false
      wantInFlight = false
      deferred = false
      pending = []
      backlog = []
      live.clear()
      tails.clear()
      blobBodies.clear()
      fullOutputs.clear()
      blobQueue = []
      blobQueued.clear()
      blobBusy = false
      lastDelta = undefined
      lastActivity = undefined
      activeRunId = undefined
      shownRuns = new Set()
      wantBranch = undefined
      shownBranch = undefined
      retrySending = false
      retryTarget = undefined
      clearRetryWatch()
      entryBranches.clear()
      entryRefs.clear()
      forkPoints = new Map()
      for (const waiters of branchWaiters.values()) for (const wake of waiters) wake()
      branchWaiters.clear()
      askCards.clear()
      askChecked.clear()
      askCovering = undefined
      askWanted = false
      answering.clear()
      pushScheduled = false
      settleIdle()
    }

    internals = { load, onRecord, onChunk, onToolOutput, onReconnect, defer, runDeferred, fetchResult, pageBack, tearDown }

    return {
      sessionId,
      status: 'idle',
      messages: [],
      overlay: [],
      permissions: NO_PERMISSION_ASKS,
      sentTick: 0,
      hasMoreBefore: false,
      loadingOlder: false,
      olderTick: 0,
      toolResults: NO_TOOL_RESULT_FETCHES,

      open: (next: string) => registry.openCurrent(next),

      send: (text, attachments = 0, segments, files) => {
        const body = text.trim()
        if (!body && !files?.length) return false
        if (!sessionId) return false
        const entry: PendingSend = {
          id: nextEntryId(),
          kind: 'pending',
          messageId: crypto.randomUUID(),
          text: body,
          ...(segments && segments.length > 0 ? { segments } : {}),
          attachments,
          ...(files?.length ? { files: [...files] } : {}),
          status: 'sending',
          seenUserIds: userMessageIds(get().messages),
        }
        entryBranches.set(entry.id, shownBranch ?? ROOT_BRANCH_ID)
        set((prev) => ({ overlay: [...prev.overlay, entry], sentTick: prev.sentTick + 1 }))
        void dispatch(entry.id, body, entry.messageId, entry.segments, entry.files)
        return true
      },

      abort: () => {
        if (!sessionId || !selectEngineBusy(get())) return
        const focus = activeRunId
        void (async () => {
          try {
            const client = await api()
            await client.commands.abort({ sessionId })
          } catch (error) {
            const failure = messageOf(error)
            notify({ level: 'error', source: 'chat.abort', title: t('notify.abortFailed'), body: failure, detail: failure })
            return
          }
          if (disposed) return
          if (abortWatch) clearTimeout(abortWatch)
          abortWatch = setTimeout(() => {
            abortWatch = undefined
            if (disposed || activeRunId !== focus) return
            notify({ level: 'warn', source: 'chat.abort', title: t('notify.abortStuck'), body: t('notify.abortStuckHint') })
          }, NEXT_ABORT_SETTLE_MS)
        })()
      },

      retry: (entryId) => {
        const entry = get().overlay.find((item) => item.id === entryId)
        if (!entry || entry.kind !== 'pending' || !sessionId) return
        set((prev) => ({
          overlay: prev.overlay.map((item) =>
            item.id === entryId
              ? { ...item, status: 'sending' as const, error: undefined, seenUserIds: userMessageIds(get().messages) }
              : item,
          ),
        }))
        void dispatch(entryId, entry.text, entry.messageId, entry.segments, entry.files)
      },

      regenerate: (messageId) => {
        if (!sessionId || !fold || !messageId || get().retryHidden) return false
        if (selectEngineBusy(get())) {
          notify({ level: 'warn', source: 'chat.retry', title: t('notify.retryBusy') })
          return false
        }
        if (retrySending || get().retryPending) return false
        const runId = messageId.split('#')[0]
        const run = fold.messages.find((m) => m.role === 'assistant' && m.id === runId)
        if (!run || run.role !== 'assistant') return false
        retrySending = true
        void (async () => {
          try {
            const client = await api()
            const answer = await client.commands.retry({ sessionId, messageId: run.userMessageId })
            if (disposed) return
            retryAnswered(messageId, { branchId: answer.branchId, runId: answer.runId })
          } catch (error) {
            if (disposed) return
            retryRefused(error)
          } finally {
            retrySending = false
          }
        })()
        return true
      },
      editMessage: (messageId, text) => editTurn(messageId, text),
      ...(backendHas('modelCompare') ? { compareModels: (messageId: string, models: readonly { providerId: string; modelId: string }[]) => compareTurn(messageId, models) } : {}),
      showBranch: (branchId) => {
        if (!fold || disposed || !(branchId in fold.branches) || branchId === wantBranch) return
        wantBranch = branchId
        compose()
      },
      respondPermission: (key, decision) => {
        const ask = get().permissions[key]
        if (!sessionId || !ask || !ask.canRespond || ask.answered) return
        const reply = nextDecisionOf(decision, ask)
        if (!reply) return
        const requestId = ask.permissionId
        answering.set(requestId, decision)
        publishLane()
        void (async () => {
          try {
            const client = await api()
            await client.commands.respondPermission({ sessionId, requestId, decision: reply })
          } catch (error) {
            if (disposed || answering.get(requestId) !== decision) return
            answering.delete(requestId)
            publishLane()
            const failure = respondFailureText(error)
            notify({ level: 'error', source: 'chat.permission', title: t('notify.permissionFailed'), body: failure, detail: messageOf(error) })
          }
        })()
      },
      loadOlder: () => {
        if (!fold || disposed || olderInFlight || !cursor?.hasMoreBefore || !cursor.before) return false
        void internals?.pageBack()
        return true
      },
      fetchToolResult: (ref) => internals?.fetchResult(ref),

      dismiss: (entryId) => {
        entryBranches.delete(entryId)
        entryRefs.delete(entryId)
        set((prev) => ({ overlay: prev.overlay.filter((entry) => entry.id !== entryId) }))
      },

      notice: (kind) => {
        set((prev) => ({ overlay: [...prev.overlay, { id: nextEntryId(), kind: 'notice' as const, notice: kind }] }))
      },

      reset: () => registry.resetAll(),
    }
  })

  const inner = internals!
  return {
    sessionId,
    store,
    getState: () => store.getState(),
    setState: (partial) => store.setState(partial),
    open: () => inner.load(),
    handleRecord: (record) => inner.onRecord(record),
    handleChunk: (payload) => inner.onChunk(payload),
    handleToolOutput: (payload) => inner.onToolOutput(payload),
    handleReconnect: () => inner.onReconnect(),
    deferCatchUp: () => inner.defer(),
    runDeferredCatchUp: () => inner.runDeferred(),
    dispose: () => inner.tearDown(),
  }
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((item, index) => item === b[index]))
}

function toolPartOf(fold: FoldedSession, toolCallId: string): Extract<FoldedPart, { kind: 'tool' }> | undefined {
  for (let i = fold.messages.length - 1; i >= 0; i -= 1) {
    const message = fold.messages[i]!
    if (message.role !== 'assistant') continue
    for (const part of message.parts) if (part.kind === 'tool' && part.id === toolCallId) return part
  }
  return undefined
}
