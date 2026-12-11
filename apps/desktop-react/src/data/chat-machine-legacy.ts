import type { PresentedResource } from '@shared/events/session-commands'
import { createStore } from 'zustand/vanilla'
import {
  createSessionProjectionState,
  reduceSessionProjection,
} from '@shared/session/projection/reducer'
import { materializeChatMessagesCached } from './chat-materialize'
import { blobRefWantsBase64 } from '@shared/session/projection/blobs'
import { StreamWater } from './stream-water'
import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionStreamPayload } from '@shared/events/envelope'
import { coreRenderMessageHasToolWork } from '@shared/session/render-anchors'
import {
  appendTail,
  applyToolProgress,
  feedTail,
  feedTailToolArgs,
  reconcileOverlay,
  handOverToLedger,
  ledgerClaimedCallIds,
  startTailTool,
  tailTextLength,
  userMessageIds,
  type FoldLens,
  type Tail,
} from './chat-fold'
import type { ProjectedMessage } from './chat-view-types'
import {
  askFromPendingInfo,
  askFromRequestEvent,
  NO_PERMISSION_ASKS,
  type PermissionAsk,
} from './permission-ask'
import { chatPort } from './chat-port'
import {
  applyToolResultBody,
  pageResultKey,
  rehangPageResults,
} from './page-results'
import { readSessionScrollAnchor } from './session-view-state'
import { markFirstScreenLanded, markFirstScreenPending } from './first-screen'
import { notify } from '../services/notify'
import { perfCount, perfSpan } from '../services/perf'
import { t } from '../i18n'
import {
  selectEngineBusy,
  type ChatRegistryHooks,
  type ChatSource,
  type ChatSourceState,
} from './chat-backend'


function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export const STREAM_R2 = readStreamR2()

function readStreamR2(): boolean {
  try {
    return globalThis.localStorage?.getItem('onething.streamR2') !== 'off'
  } catch {
    return true
  }
}

export const REFOLD_THROTTLE_MS = 3000

export const CHAT_PAGE_LIMIT = 24

export const CHAT_PAGE_HUNT_LIMIT = 8

export const ABORT_SETTLE_MS = 3000

export const RETRY_SETTLE_MS = 3000

interface LiveFold {
  state: ReturnType<typeof createSessionProjectionState>
  lastSeq: number
  pending: boolean
  hydrated: boolean
  lastRefoldAt: number
  refoldScheduled: boolean
}

function discardedPartsOf(record: unknown): ReadonlySet<number> | undefined {
  const event = record as { type?: unknown; data?: { willRetry?: unknown; discardParts?: unknown } }
  if (event?.type !== 'request/error' || event.data?.willRetry !== true) return undefined
  const parts = event.data.discardParts
  if (!Array.isArray(parts) || parts.length === 0) return undefined
  return new Set(parts.filter((part): part is number => typeof part === 'number'))
}

const PENDING_LEDGER_CAP = 1024

const NODE_CREATING_LEDGER_TYPES = new Set([
  'run/start',
  'user/message',
  'system/message',
  'message/imported',
  'user/message-edited',
  'session/created',
])

const NO_TOOL_RESULT_FETCHES: Readonly<Record<string, 'loading' | 'failed'>> = Object.freeze({})

function samePermissionLane(
  a: Readonly<Record<string, PermissionAsk>>,
  b: Readonly<Record<string, PermissionAsk>>,
): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    const x = a[key]
    const y = b[key]
    if (!y) return false
    if (
      x.permissionId !== y.permissionId ||
      x.title !== y.title ||
      x.type !== y.type ||
      x.permissionQueued !== y.permissionQueued ||
      x.canRespond !== y.canRespond ||
      x.answered !== y.answered ||
      x.alwaysScope?.scheme !== y.alwaysScope?.scheme ||
      String(x.pattern) !== String(y.pattern)
    ) {
      return false
    }
  }
  return true
}

function newFold(): LiveFold {
  return {
    state: createSessionProjectionState(),
    lastSeq: 0,
    pending: true,
    lastRefoldAt: 0,
    hydrated: false,
    refoldScheduled: false,
  }
}

const raf: (fn: () => void) => void =
  typeof globalThis.requestAnimationFrame === 'function'
    ? (fn) => void globalThis.requestAnimationFrame(() => fn())
    : (fn) => void setTimeout(fn, 0)

export interface LegacyChatMachine extends ChatSource {
  handleEvent: (envelope: SessionEventEnvelope) => void
  handleStream: (payload: SessionStreamPayload) => void
  handleReconnect: () => void
}

export function createChatSource(sessionId: string, registry: ChatRegistryHooks): LegacyChatMachine {

  let fold: LiveFold | undefined
  let resyncInFlight = false
  let reconnectAfterResync = false
  let tail: Tail | undefined
  let tailLens: { messageId: string; lens: FoldLens } | undefined
  let tailReceived: { messageId: string; chars: number } | undefined
  let lastDelta: { messageId: string; at: number } | undefined
  let lastActivity: { messageId: string; at: number } | undefined
  let water: StreamWater | undefined
  let blobEpoch = 0
  let pendingLedger: Array<Record<string, unknown>> = []
  let abortWatch: ReturnType<typeof setTimeout> | undefined
  let retryWatch: ReturnType<typeof setTimeout> | undefined
  let pageBase: ProjectedMessage[] | undefined
  let pageCursor: { hasMoreBefore: boolean; nextBefore?: string } = { hasMoreBefore: false }
  let loadingOlder = false
  const resultBodies = new Map<string, unknown>()
  const resultFetching = new Set<string>()
  let openSeq = 0
  let permissionRev = 0
  let pushScheduled = false
  let entrySeq = 0
  let disposed = false
  let opening: Promise<void> | undefined

  const blobs = new Map<string, string>()
  const blobsMissing = new Set<string>()
  const blobsInFlight = new Set<string>()

  const nextEntryId = () => `out-${(entrySeq += 1)}`

  let internals: {
    load: () => Promise<void>
    onEvent: (envelope: SessionEventEnvelope) => void
    onStream: (payload: SessionStreamPayload) => void
    onReconnect: () => void
    tearDown: () => void
  } | undefined

  const store = createStore<ChatSourceState>()((set, get) => {
    function resolveBlob(ref: { hash: string; bytes: number; mime?: string }): string | undefined {
      if (!sessionId) return undefined
      const key = `${sessionId}:${ref.hash}`
      const hit = blobs.get(key)
      if (hit !== undefined) return hit
      if (blobsMissing.has(key) || blobsInFlight.has(key)) return undefined
      blobsInFlight.add(key)
      void (async () => {
        try {
          const port = await chatPort()
          const { base64 } = await port.readBlob(sessionId, ref.hash)
          if (!base64) blobsMissing.add(key)
          else blobs.set(key, blobRefWantsBase64(ref) ? base64 : decodeBase64Utf8(base64))
        } catch {
          blobsMissing.add(key)
        } finally {
          blobsInFlight.delete(key)
          blobEpoch += 1
          schedulePush()
        }
      })()
      return undefined
    }

    function clearRetryWatch(): void {
      if (retryWatch) clearTimeout(retryWatch)
      retryWatch = undefined
    }

    let mergeMemo: { base: readonly ProjectedMessage[] | undefined; folded: readonly ProjectedMessage[]; out: ProjectedMessage[] } | undefined
    function mergePageAndFold(
      base: ProjectedMessage[] | undefined,
      folded: ProjectedMessage[],
    ): ProjectedMessage[] {
      if (!base) return folded
      if (folded.length === 0) return base
      if (mergeMemo && mergeMemo.base === base && mergeMemo.folded === folded) return mergeMemo.out
      const byId = new Map(folded.map(message => [message.id, message]))
      const out: ProjectedMessage[] = []
      for (const message of base) {
        const live = byId.get(message.id)
        if (live) {
          out.push(live)
          byId.delete(message.id)
        } else out.push(message)
      }
      for (const message of folded) if (byId.has(message.id)) out.push(message)
      mergeMemo = { base, folded, out }
      return out
    }

    function patchToolResultFetch(key: string, state: 'loading' | 'failed' | undefined): void {
      const prev = get().toolResults
      if (prev[key] === state) return
      const next = { ...prev }
      if (state === undefined) delete next[key]
      else next[key] = state
      set({ toolResults: Object.keys(next).length === 0 ? NO_TOOL_RESULT_FETCHES : next })
    }

    function compose(): void {
      if (!fold || fold.pending) return
      perfSpan('chat.compose', () => {
        const projected = materializeChatMessagesCached(
          fold!.state,
          STREAM_R2 ? { resolveBlob, includePartIndex: true } : { resolveBlob },
          blobEpoch,
          STREAM_R2 ? water : undefined,
        )
        const base = mergePageAndFold(pageBase, projected.messages)
        const overlay = reconcileOverlay(get().overlay, base)
        const activeMessageId = projected.activeRun?.messageId
        const opensNewRun =
          get().activeMessageId === undefined &&
          activeMessageId !== undefined &&
          get().retryPending !== undefined
        if (opensNewRun) clearRetryWatch()
        set({
          status: 'ready',
          error: undefined,
          messages: STREAM_R2 ? base : appendTail(base, tail, tailCoverage()),
          activeMessageId,
          lastDeltaAt:
            activeMessageId !== undefined && lastDelta?.messageId === activeMessageId
              ? lastDelta.at
              : undefined,
          lastActivityAt:
            activeMessageId !== undefined && lastActivity?.messageId === activeMessageId
              ? lastActivity.at
              : undefined,
          overlay,
          ...(opensNewRun ? { retryPending: undefined } : {}),
        })
      })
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

    function contentLengthOf(messageId: string): number {
      if (!fold) return 0
      return messageOf(fold.state, messageId)?.content?.length ?? 0
    }

    function messageOf(state: ReturnType<typeof createSessionProjectionState>, messageId: string) {
      return materializeChatMessagesCached(state, { resolveBlob }, blobEpoch).messages.find(
        (message) => message.id === messageId,
      )
    }

    function lensOf(state: ReturnType<typeof createSessionProjectionState>, messageId: string): FoldLens {
      const found = messageOf(state, messageId)
      const parts = (found?.contentParts ?? []) as ReadonlyArray<{ type?: string; content?: string }>
      let reasoningInline = 0
      for (const part of parts) {
        if (part.type === 'reasoning') reasoningInline += part.content?.length ?? 0
      }
      const hasToolWork = found ? coreRenderMessageHasToolWork(found) : false
      return {
        content: found?.content?.length ?? 0,
        reasoningTop: found?.reasoning?.length ?? 0,
        reasoningInline,
        contentPlaceable: !(hasToolWork && parts.length === 0),
        ledgerToolCallIds: ledgerClaimedCallIds(found),
      }
    }

    function tailCoverage(): number | undefined {
      if (!tail || tailReceived?.messageId !== tail.messageId) return undefined
      return Math.max(0, tailReceived.chars - tailTextLength(tail))
    }

    function handOverTail(state: ReturnType<typeof createSessionProjectionState>): void {
      if (!tail || tailLens?.messageId !== tail.messageId) return
      const covered = { ...tailLens.lens, content: tailCoverage() ?? tailLens.lens.content }
      const { tail: next, taken } = handOverToLedger(tail, covered, lensOf(state, tail.messageId))
      tail = next
      tailLens = next
        ? {
            messageId: next.messageId,
            lens: {
              content: covered.content + taken.content,
              reasoningTop: covered.reasoningTop + taken.reasoningTop,
              reasoningInline: covered.reasoningInline + taken.reasoningInline,
            },
          }
        : undefined
    }

    function rebaseTailLens(state: ReturnType<typeof createSessionProjectionState>): void {
      if (!tail) {
        tailLens = undefined
        return
      }
      if (tailLens?.messageId === tail.messageId) return
      tailLens = { messageId: tail.messageId, lens: lensOf(state, tail.messageId) }
    }

    function reportWaterGap(messageId: string, kind: string): void {
      perfCount('stream.water.gap', {
        session: sessionId,
        message: messageId,
        kind,
        total: water?.gapCount,
      })
    }

    function settleWater(state: ReturnType<typeof createSessionProjectionState>, mine: LiveFold): void {
      if (!water) return
      const projected = materializeChatMessagesCached(
        state,
        { resolveBlob, includePartIndex: true },
        blobEpoch,
      )
      let diverged = 0
      for (const message of projected.messages) {
        const drawable = new Map<number, number>()
        const ledgerText = new Map<number, string>()
        for (const part of (message.contentParts ?? []) as Array<{ partIndex?: number; content?: string }>) {
          if (part.partIndex === undefined) continue
          drawable.set(part.partIndex, part.content?.length ?? 0)
          ledgerText.set(part.partIndex, part.content ?? '')
        }
        if (drawable.size > 0) {
          const result = water.settle(message.id, drawable, index => ledgerText.get(index))
          if (result.diverged > 0) {
            diverged += result.diverged
            perfCount('stream.water.divergence', {
              session: sessionId,
              message: message.id,
              parts: result.diverged,
              total: water.divergenceCount,
            })
          }
        }
        const ledgerCallIds = ledgerClaimedCallIds(message)
        if (ledgerCallIds.size > 0) water.settleTools(message.id, ledgerCallIds)
      }
      if (diverged > 0) scheduleRefold(mine)
    }

    async function resync(token: number): Promise<void> {
      const mine = fold
      if (!mine || token !== openSeq || disposed) return
      mine.refoldScheduled = false
      mine.lastRefoldAt = Date.now()
      resyncInFlight = true
      try {
        if (await runPageLoad(token, pageBase?.[0]?.id ?? anchorMessageId())) return
        if (token !== openSeq || fold !== mine || disposed) return
        await refoldFromLedger(token)
      } finally {
        resyncInFlight = false
        if (reconnectAfterResync && token === openSeq && fold === mine && !disposed) {
          reconnectAfterResync = false
          scheduleRefold(mine)
        }
      }
    }

    function onReconnect(): void {
      if (!fold || disposed) return
      if (resyncInFlight) reconnectAfterResync = true
      else if (fold.hydrated) scheduleRefold(fold)
    }

    function anchorMessageId(): string | undefined {
      const anchor = readSessionScrollAnchor(sessionId)
      return anchor && anchor !== 'bottom' ? anchor.messageId : undefined
    }

    async function runPageLoad(token: number, cover: string | undefined): Promise<boolean> {
      const mine = fold
      if (!mine) return false
      let collected: ProjectedMessage[] = []
      let cursor: { hasMoreBefore: boolean; nextBefore?: string } = { hasMoreBefore: false }
      let watermark = 0
      try {
        const port = await chatPort()
        for (let hunted = 0; hunted < CHAT_PAGE_HUNT_LIMIT; hunted += 1) {
          const before = hunted === 0 ? undefined : cursor.nextBefore
          if (hunted > 0 && !before) break
          const page = await port.readPage(sessionId, {
            limit: CHAT_PAGE_LIMIT,
            ...(before ? { before } : {}),
          })
          if (token !== openSeq || fold !== mine || disposed) return true
          if (page.activeMessageId) return false
          const older = rehangPageResults(page.messages, page.results, resultBodies)
          collected = hunted === 0 ? older : [...older, ...collected]
          if (hunted === 0) watermark = page.watermark
          cursor = {
            hasMoreBefore: page.hasMoreBefore,
            ...(page.nextBefore ? { nextBefore: page.nextBefore } : {}),
          }
          if (!cover || collected.some(message => message.id === cover)) break
          if (!page.hasMoreBefore) break
        }
      } catch {
        return false
      }
      if (token !== openSeq || fold !== mine || disposed) return true

      pageBase = collected
      pageCursor = cursor
      mergeMemo = undefined
      mine.state = createSessionProjectionState()
      mine.lastSeq = watermark
      mine.pending = false
      mine.hydrated = true
      handOverTail(mine.state)
      const drained = pendingLedger
      pendingLedger = []
      drained.sort((a, b) => ((a.seq as number) ?? 0) - ((b.seq as number) ?? 0))
      for (const record of drained) feedLedger(record)
      set({ hasMoreBefore: cursor.hasMoreBefore })
      compose()
      void reconcilePermissions(token)
      return true
    }

    async function refoldFromLedger(token: number): Promise<void> {
      const mine = fold
      if (!mine) return
      mine.refoldScheduled = false
      mine.lastRefoldAt = Date.now()
      try {
        const port = await chatPort()
        const { events } = await port.listRaw(sessionId)
        if (token !== openSeq || fold !== mine || disposed) return
        let state = createSessionProjectionState()
        let lastSeq = 0
        for (const event of events ?? []) {
          state = reduceSessionProjection(state, event as never)
          const seq = (event as { seq?: number }).seq
          if (typeof seq === 'number' && seq > lastSeq) lastSeq = seq
        }
        pageBase = undefined
        pageCursor = { hasMoreBefore: false }
        mergeMemo = undefined
        set({ hasMoreBefore: false })
        mine.state = state
        mine.lastSeq = lastSeq
        mine.pending = false
        mine.hydrated = true
        handOverTail(state)
        const drained = pendingLedger
        pendingLedger = []
        drained.sort((a, b) => ((a.seq as number) ?? 0) - ((b.seq as number) ?? 0))
        for (const record of drained) feedLedger(record)
        compose()
        void reconcilePermissions(token)
      } catch (error) {
        if (token !== openSeq || disposed) return
        set({ status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    }

    function scheduleRefold(mine: LiveFold): void {
      mine.pending = true
      if (mine.refoldScheduled) return
      mine.refoldScheduled = true
      const token = openSeq
      const wait = Math.max(0, mine.lastRefoldAt + REFOLD_THROTTLE_MS - Date.now())
      setTimeout(() => void resync(token), wait)
    }

    function markActivity(messageId: string): void {
      lastActivity = { messageId, at: Date.now() }
    }

    function ledgerLandsOnFold(mine: LiveFold, record: Record<string, unknown>): boolean {
      if (!pageBase) return true
      const type = record.type
      if (typeof type !== 'string') return true
      if (type === 'session/cleared' || type === 'session/compacted') return false
      if (NODE_CREATING_LEDGER_TYPES.has(type)) return true
      const data = record.data as Record<string, unknown> | undefined
      const runId = data?.runId
      if (typeof runId === 'string') return mine.state.runs.has(runId)
      const messageId = data?.messageId
        ?? (data?.message as Record<string, unknown> | undefined)?.id
      if (typeof messageId === 'string') return mine.state.byMessageId.has(messageId)
      return true
    }

    function feedLedger(record: unknown): void {
      const mine = fold
      if (!mine) return
      const seq = (record as { seq?: unknown })?.seq
      if (typeof seq !== 'number' || !Number.isFinite(seq)) return
      if (mine.pending) {
        pendingLedger.push(record as Record<string, unknown>)
        if (pendingLedger.length > PENDING_LEDGER_CAP) pendingLedger.length = 0
        return
      }
      if (seq <= mine.lastSeq) return
      if (seq !== mine.lastSeq + 1) {
        scheduleRefold(mine)
        return
      }
      if (!ledgerLandsOnFold(mine, record as Record<string, unknown>)) {
        scheduleRefold(mine)
        return
      }
      mine.state = reduceSessionProjection(mine.state, record as never)
      mine.lastSeq = seq
      if (mine.hydrated && (record as { type?: unknown }).type === 'run/end') {
        registry.announceRunEnded(sessionId)
      }
      const activeRun = mine.state.activeRun
      if (activeRun) {
        const type = (record as { type?: unknown }).type
        const runId = (record as { data?: { runId?: unknown } }).data?.runId
        if (
          typeof type === 'string' &&
          runId === activeRun.runId &&
          (type.startsWith('tool/') ||
            type === 'assistant/first-token' ||
            type === 'assistant/part-end')
        ) {
          markActivity(activeRun.messageId)
        }
      }
      const discarded = discardedPartsOf(record)
      if (STREAM_R2 && discarded) water?.discardParts(discarded)
      if (STREAM_R2) settleWater(mine.state, mine)
      handOverTail(mine.state)
      schedulePush()
    }

    function patchPermissions(
      next: (prev: Readonly<Record<string, PermissionAsk>>) => Readonly<Record<string, PermissionAsk>>,
    ): void {
      const prev = get().permissions
      const after = next(prev)
      if (after === prev) return
      permissionRev += 1
      set({ permissions: after })
    }

    function dropAsks(pick: (ask: PermissionAsk) => boolean): void {
      patchPermissions((prev) => {
        const doomed = Object.values(prev).filter(pick)
        if (doomed.length === 0) return prev
        const after = { ...prev }
        for (const ask of doomed) delete after[ask.toolCallId]
        return after
      })
    }

    function foldPermissionEvent(event: { type?: string }): boolean {
      if (event?.type === SESSION_EVENT_TYPES.PERMISSION_REQUEST) {
        const ask = askFromRequestEvent(event as never)
        if (!ask.toolCallId) return true
        patchPermissions((prev) => ({ ...prev, [ask.toolCallId]: ask }))
        return true
      }
      if (event?.type === SESSION_EVENT_TYPES.PERMISSION_QUEUED) {
        const queued = event as { toolCallId?: string; requestId?: string; messageId?: string }
        const id = queued.toolCallId
        if (!id) return true
        patchPermissions((prev) => {
          if (prev[id]?.canRespond) return prev
          const before = prev[id]
          return {
            ...prev,
            [id]: {
              toolCallId: id,
              permissionId: queued.requestId ?? before?.permissionId ?? '',
              title: before?.title ?? '',
              type: before?.type ?? '',
              ...(before?.pattern !== undefined ? { pattern: before.pattern } : {}),
              ...(before?.alwaysScope ? { alwaysScope: before.alwaysScope } : {}),
              permissionQueued: true,
              canRespond: false,
            },
          }
        })
        return true
      }
      if (event?.type === SESSION_EVENT_TYPES.PERMISSION_SETTLED) {
        const ids = new Set((event as { toolCallIds?: string[] }).toolCallIds ?? [])
        dropAsks((ask) => ids.has(ask.toolCallId))
        return true
      }
      if (event?.type === SESSION_EVENT_TYPES.PERMISSION_TIMEOUT) {
        const requestId = (event as { requestId?: string }).requestId
        if (requestId) dropAsks((ask) => ask.permissionId === requestId)
        return true
      }
      return false
    }

    async function reconcilePermissions(token: number): Promise<void> {
      const rev = permissionRev
      try {
        const port = await chatPort()
        const response = await port.listPendingPermissions(sessionId)
        if (token !== openSeq || disposed) return
        if (!response?.success) return
        if (permissionRev !== rev) return
        const next: Record<string, PermissionAsk> = {}
        for (const info of response.pending ?? []) {
          const ask = askFromPendingInfo(info)
          if (ask) next[ask.toolCallId] = ask
        }
        const prev = get().permissions
        if (samePermissionLane(prev, next)) return
        permissionRev += 1
        set({ permissions: next })
      } catch {
      }
    }

    function onEvent(envelope: SessionEventEnvelope): void {
      const event = envelope.event as {
        type?: string
        record?: unknown
        messageId?: string
        toolCallId?: string
        toolName?: string
        toolCall?: { timestamp?: number }
        data?: { error?: string }
      }
      if (event?.type === SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT) {
        feedLedger(event.record)
        return
      }
      if (foldPermissionEvent(envelope.event as { type?: string })) return
      if (event?.type === SESSION_EVENT_TYPES.TOOL_INPUT_START) {
        if (!event.messageId || !event.toolCallId || !event.toolName) return
        markActivity(event.messageId)
        if (STREAM_R2) {
          water?.openTool(
            event.messageId,
            event.toolCallId,
            event.toolName,
            event.toolCall?.timestamp ?? Date.now(),
          )
          schedulePush()
          return
        }
        tail = startTailTool(
          tail,
          event.messageId,
          event.toolCallId,
          event.toolName,
          event.toolCall?.timestamp ?? Date.now(),
        )
        if (fold) rebaseTailLens(fold.state)
        schedulePush()
        return
      }
      if (
        event?.type === SESSION_EVENT_TYPES.STREAM_COMPLETE ||
        event?.type === SESSION_EVENT_TYPES.STREAM_ERROR ||
        event?.type === SESSION_EVENT_TYPES.STREAM_ABORTED
      ) {
        tail = undefined
        tailLens = undefined
        tailReceived = undefined
        const settledMessageId = (event as { messageId?: string }).messageId
        if (settledMessageId) water?.clearMessage(settledMessageId)
        else water?.clear()
        if (event?.type === SESSION_EVENT_TYPES.STREAM_ERROR && get().retryPending) {
          const reason = event.data?.error
          clearRetryWatch()
          set({ retryPending: undefined })
          notify({
            level: 'error',
            source: 'chat.retry',
            title: t('notify.retryRejected'),
            ...(reason ? { body: reason, detail: reason } : {}),
          })
        }
        schedulePush()
      }
    }

    function onStream(payload: SessionStreamPayload): void {
      const chunk = payload.chunk as {
        type?: string
        text?: string
        reasoning?: string
        placement?: 'top' | 'inline'
        messageId?: string
        turnIndex?: number
        toolCallId?: string
        argsTextDelta?: string
        ratio?: number
        outputTail?: string
        message?: string
        stamp?: import('@shared/events/index.js').StreamDeltaStamp
      }
      const messageId = chunk?.messageId
      if (!messageId) return
      if (
        chunk.type === 'text-delta' ||
        chunk.type === 'reasoning-delta' ||
        chunk.type === 'tool-input-delta'
      ) {
        lastDelta = { messageId, at: Date.now() }
        markActivity(messageId)
      }
      if (chunk.type === 'tool-progress') {
        if (!chunk.toolCallId) return
        const progress = {
          ...(chunk.message !== undefined ? { message: chunk.message } : {}),
          ...(chunk.ratio !== undefined ? { ratio: chunk.ratio } : {}),
          ...(chunk.outputTail !== undefined ? { outputTail: chunk.outputTail } : {}),
        }
        if (STREAM_R2) water?.feedToolProgress(messageId, chunk.toolCallId, progress)
        else tail = applyToolProgress(tail, messageId, chunk.toolCallId, progress)
        markActivity(messageId)
        schedulePush()
        return
      }
      const hasContent = get().messages.some(
        (message) => message.id === messageId && Boolean(message.content),
      )
      if (STREAM_R2) {
        const text = chunk.type === 'text-delta'
          ? chunk.text
          : chunk.type === 'reasoning-delta'
            ? chunk.reasoning
            : chunk.type === 'tool-input-delta'
              ? chunk.argsTextDelta
              : undefined
        if (!text) return
        const stamp = chunk.stamp
        if (!water || !stamp) {
          perfCount('stream.water.drop', {
            session: sessionId,
            message: messageId,
            kind: chunk.type,
            reason: !water ? 'water-unavailable' : 'missing-stamp',
          })
          schedulePush()
          return
        }
        if (chunk.type === 'tool-input-delta') {
          if (chunk.toolCallId) {
            const result = water.feedToolArgs(messageId, chunk.toolCallId, stamp.charOffset, text)
            if (result.outcome === 'gap') reportWaterGap(messageId, 'tool-input')
          }
        } else {
          const result = water.feed(stamp, text, chunk.placement)
          if (result.outcome === 'gap') reportWaterGap(messageId, stamp.kind)
        }
        schedulePush()
        return
      }

      if (chunk.type === 'text-delta' && chunk.text) {
        tailReceived =
          tailReceived?.messageId === messageId
            ? { messageId, chars: tailReceived.chars + chunk.text.length }
            : { messageId, chars: contentLengthOf(messageId) + chunk.text.length }
        tail = feedTail(tail, messageId, 'text', chunk.text, undefined, undefined, chunk.turnIndex)
      } else if (chunk.type === 'reasoning-delta' && chunk.reasoning) {
        tail = feedTail(
          tail,
          messageId,
          'reasoning',
          chunk.reasoning,
          chunk.placement,
          hasContent,
          chunk.turnIndex,
        )
      } else if (chunk.type === 'tool-input-delta' && chunk.toolCallId && chunk.argsTextDelta) {
        tail = feedTailToolArgs(tail, messageId, chunk.toolCallId, chunk.argsTextDelta)
      } else {
        return
      }
      if (fold) rebaseTailLens(fold.state)
      schedulePush()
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

    async function runLoad(): Promise<void> {
      if (disposed) return
      if (!sessionId) {
        if (get().status === 'idle' && get().messages.length === 0) return
        set({
          status: 'idle',
          error: undefined,
          messages: [],
          activeMessageId: undefined,
          lastDeltaAt: undefined,
          lastActivityAt: undefined,
        })
        return
      }
      if (fold) return
      if (abortWatch) clearTimeout(abortWatch)
      abortWatch = undefined
      clearRetryWatch()
      const token = (openSeq += 1)
      fold = newFold()
      water = new StreamWater()
      lastDelta = undefined
      lastActivity = undefined
      tail = undefined
      tailLens = undefined
      tailReceived = undefined
      pendingLedger = []
      pageBase = undefined
      pageCursor = { hasMoreBefore: false }
      mergeMemo = undefined
      loadingOlder = false
      set({
        sessionId,
        status: 'loading',
        error: undefined,
        messages: [],
        activeMessageId: undefined,
        overlay: [],
        permissions: NO_PERMISSION_ASKS,
        retryPending: undefined,
        hasMoreBefore: false,
        loadingOlder: false,
      })

      await registry.ensureSubscribed()
      if (token !== openSeq || disposed) return
      await resync(token)
    }

    async function dispatch(
      entryId: string,
      target: string,
      text: string,
      messageId?: string,
      files?: readonly File[],
      presented?: readonly PresentedResource[],
    ): Promise<void> {
      try {
        const port = await chatPort()
        const result = presented?.length
          ? await port.sendMessage(target, text, messageId, files, presented)
          : files?.length
            ? await port.sendMessage(target, text, messageId, files)
            : await port.sendMessage(target, text, messageId)
        if (result?.success) return
        failEntry(entryId, result?.error || 'session-command.emit 未成功')
      } catch (error) {
        failEntry(entryId, error instanceof Error ? error.message : String(error))
      }
    }

    function failEntry(entryId: string, error: string): void {
      set((prev) => ({
        overlay: prev.overlay.map((entry) =>
          entry.kind === 'pending' && entry.id === entryId
            ? { ...entry, status: 'failed' as const, error }
            : entry,
        ),
      }))
      notify({
        level: 'error',
        source: 'chat.send',
        title: t('notify.sendFailed'),
        body: error,
        detail: error,
      })
    }

    function tearDown(): void {
      if (disposed) return
      disposed = true
      if (abortWatch) clearTimeout(abortWatch)
      abortWatch = undefined
      clearRetryWatch()
      openSeq += 1
      permissionRev += 1
      opening = undefined
      fold = undefined
      water = undefined
      tail = undefined
      tailLens = undefined
      tailReceived = undefined
      lastDelta = undefined
      lastActivity = undefined
      pendingLedger = []
      pageBase = undefined
      pageCursor = { hasMoreBefore: false }
      mergeMemo = undefined
      loadingOlder = false
      resultBodies.clear()
      resultFetching.clear()
      pushScheduled = false
      blobs.clear()
      blobsMissing.clear()
      blobsInFlight.clear()
    }

    internals = { load, onEvent, onStream, onReconnect, tearDown }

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

      send: (text, attachments = 0, segments, files, presented) => {
        const body = text.trim()
        if (!body && !files?.length) return false
        const target = get().sessionId
        if (!target) return false
        const entry = {
          id: nextEntryId(),
          kind: 'pending' as const,
          messageId: crypto.randomUUID(),
          text: body,
          ...(segments && segments.length > 0 ? { segments } : {}),
          attachments,
          ...(files?.length ? { files: [...files] } : {}),
          ...(presented?.length ? { presented: [...presented] } : {}),
          status: 'sending' as const,
          seenUserIds: userMessageIds(get().messages),
        }
        set((prev) => ({ overlay: [...prev.overlay, entry], sentTick: prev.sentTick + 1 }))
        dispatch(entry.id, target, body, entry.messageId, entry.files, entry.presented)
        return true
      },

      abort: () => {
        const target = get().sessionId
        if (!target) return
        if (!selectEngineBusy(get())) return
        const focus = get().activeMessageId

        void (async () => {
          let failure: string | undefined
          try {
            const port = await chatPort()
            const result = await port.abort(target)
            if (!result?.success) failure = result?.error || 'session-command.emit 未成功'
          } catch (error) {
            failure = error instanceof Error ? error.message : String(error)
          }
          if (failure) {
            notify({
              level: 'error',
              source: 'chat.abort',
              title: t('notify.abortFailed'),
              body: failure,
              detail: failure,
            })
            return
          }
          if (abortWatch) clearTimeout(abortWatch)
          abortWatch = setTimeout(() => {
            abortWatch = undefined
            const now = get()
            if (disposed || now.sessionId !== target || now.activeMessageId !== focus) return
            notify({
              level: 'warn',
              source: 'chat.abort',
              title: t('notify.abortStuck'),
              body: t('notify.abortStuckHint'),
            })
          }, ABORT_SETTLE_MS)
        })()
      },

      retry: (entryId) => {
        const entry = get().overlay.find((item) => item.id === entryId)
        if (!entry || entry.kind !== 'pending') return
        const target = get().sessionId
        if (!target) return
        set((prev) => ({
          overlay: prev.overlay.map((item) =>
            item.id === entryId
              ?
                { ...item, status: 'sending' as const, error: undefined, seenUserIds: userMessageIds(get().messages) }
              : item,
          ),
        }))
        void dispatch(entryId, target, entry.text, entry.messageId, entry.files, entry.presented)
      },

      regenerate: (messageId) => {
        const target = get().sessionId
        if (!target || !messageId) return false
        if (selectEngineBusy(get())) {
          notify({
            level: 'warn',
            source: 'chat.retry',
            title: t('notify.retryBusy'),
            body: t('notify.retryBusyHint'),
          })
          return false
        }
        if (get().retryPending) return false

        void (async () => {
          let failure: string | undefined
          try {
            const port = await chatPort()
            const result = await port.retryMessage(target, messageId)
            if (!result?.success) failure = result?.error || 'session-command.emit 未成功'
          } catch (error) {
            failure = error instanceof Error ? error.message : String(error)
          }
          if (failure) {
            notify({
              level: 'error',
              source: 'chat.retry',
              title: t('notify.retryFailed'),
              body: failure,
              detail: failure,
            })
            return
          }
          const now = get()
          if (disposed || now.sessionId !== target) return
          if (selectEngineBusy(now)) return
          set({ retryPending: { messageId, at: Date.now() } })
          clearRetryWatch()
          retryWatch = setTimeout(() => {
            retryWatch = undefined
            const later = get()
            if (disposed || later.sessionId !== target) return
            if (later.retryPending?.messageId !== messageId) return
            set({ retryPending: undefined })
            notify({
              level: 'warn',
              source: 'chat.retry',
              title: t('notify.retryStuck'),
              body: t('notify.retryStuckHint'),
            })
          }, RETRY_SETTLE_MS)
        })()
        return true
      },

      respondPermission: (toolCallId, decision) => {
        const target = get().sessionId
        if (!target) return
        const ask = get().permissions[toolCallId]
        if (!ask || !ask.canRespond || ask.answered) return
        patchPermissions((prev) => {
          const current = prev[toolCallId]
          if (!current) return prev
          return { ...prev, [toolCallId]: { ...current, canRespond: false, answered: decision } }
        })
        void (async () => {
          let failure: string | undefined
          try {
            const port = await chatPort()
            const result = await port.respondPermission(target, toolCallId, decision)
            if (!result?.success) failure = result?.error || 'session-command.emit 未成功'
          } catch (error) {
            failure = error instanceof Error ? error.message : String(error)
          }
          if (!failure) return
          if (disposed || get().sessionId !== target) return
          patchPermissions((prev) => {
            const current = prev[toolCallId]
            if (!current || current.answered !== decision) return prev
            const { answered: _answered, ...rest } = current
            return { ...prev, [toolCallId]: { ...rest, canRespond: true } }
          })
          notify({
            level: 'error',
            source: 'chat.permission',
            title: t('notify.permissionFailed'),
            body: failure,
            detail: failure,
          })
        })()
      },

      loadOlder: () => {
        const before = pageCursor.nextBefore
        if (loadingOlder || !pageBase || !pageCursor.hasMoreBefore || !before) return false
        loadingOlder = true
        set({ loadingOlder: true })
        const token = openSeq
        void (async () => {
          try {
            const port = await chatPort()
            const page = await port.readPage(sessionId, { limit: CHAT_PAGE_LIMIT, before })
            if (token !== openSeq || disposed || !pageBase) return
            const known = new Set(pageBase.map((message) => message.id))
            const older = rehangPageResults(page.messages, page.results, resultBodies)
              .filter((message) => !known.has(message.id))
            pageBase = [...older, ...pageBase]
            pageCursor = {
              hasMoreBefore: page.hasMoreBefore,
              ...(page.nextBefore ? { nextBefore: page.nextBefore } : {}),
            }
            mergeMemo = undefined
            set((prev) => ({ hasMoreBefore: page.hasMoreBefore, olderTick: prev.olderTick + 1 }))
            compose()
          } catch {
          } finally {
            if (token === openSeq && !disposed) {
              loadingOlder = false
              set({ loadingOlder: false })
            }
          }
        })()
        return true
      },

      fetchToolResult: (ref) => {
        const key = pageResultKey(ref)
        if (resultBodies.has(key) || resultFetching.has(key)) return
        resultFetching.add(key)
        patchToolResultFetch(key, 'loading')
        const token = openSeq
        void (async () => {
          try {
            const port = await chatPort()
            const value = await port.readToolResult(sessionId, ref.toolCallId, ref.slot)
            if (token !== openSeq || disposed) return
            if (value === undefined) {
              patchToolResultFetch(key, 'failed')
              return
            }
            resultBodies.set(key, value)
            patchToolResultFetch(key, undefined)
            if (pageBase) {
              pageBase = applyToolResultBody(pageBase, key, value)
              mergeMemo = undefined
            }
            compose()
          } catch {
            if (token === openSeq && !disposed) patchToolResultFetch(key, 'failed')
          } finally {
            resultFetching.delete(key)
          }
        })()
      },

      dismiss: (entryId) => {
        set((prev) => ({ overlay: prev.overlay.filter((entry) => entry.id !== entryId) }))
      },

      notice: (kind) => {
        set((prev) => ({
          overlay: [...prev.overlay, { id: nextEntryId(), kind: 'notice' as const, notice: kind }],
        }))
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
    handleEvent: (envelope) => inner.onEvent(envelope),
    handleStream: (payload) => inner.onStream(payload),
    handleReconnect: () => inner.onReconnect(),
    dispose: () => inner.tearDown(),
  }
}
