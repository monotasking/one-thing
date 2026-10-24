import type { ContractClient } from '@onething/client-next/client-next-client'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import { fold as foldRecord, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { createStore } from 'zustand/vanilla'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { selectEngineBusy, type ChatRegistryHooks, type ChatSource, type ChatSourceState } from '../chat-backend'
import { reconcileOverlay, userMessageIds, type PendingSend } from '../chat-fold'
import { markFirstScreenLanded, markFirstScreenPending } from '../first-screen'
import { messageOf } from '../kernel'
import { NO_PERMISSION_ASKS } from '../permission-ask'
import { foldedView, type LivePart } from './folded-view'
import { nextApi } from './next-connection'

/**
 * **新后端那一台「一条会话一台」的聊天数据机器**(S4-b 笔 2「第一条路」;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.3、§3、§6 笔 2)。
 *
 * 与旧机器(`../chat-machine-legacy.ts`)交**同一份** `ChatSourceState`,所以组件一个字不改;里面的词汇
 * 全是新后端的:账本记录、契约 `fold`、`part.chunk` 信号。谁造它、谁喂它:`chat-backend-next.ts` 造,
 * 把全局流上这条会话的记录与块喂进三只进料口(`NextChatMachine`)。
 *
 * ── 一句话 ────────────────────────────────────────────────────────────
 * **屏幕上那棵树 = 契约 `fold` 折出来的会话 + 在飞的块 + overlay**,摆成旧形那一步是纯函数
 * `folded-view.ts`。这只文件里没有一处「从记录推导消息结构」的代码。
 *
 * ── 取数与增量 ─────────────────────────────────────────────────────────
 *  1. **起底**:先等全局流接上(`registry.ensureSubscribed()`,先订上再拉),再 `session.get` 整份折账;
 *     起底期间到的记录先攒着,回来按 seq 排空;
 *  2. **增量**:记录按本账的 `lastSeq` —— 不大于它就丢,正好接上就用契约 `fold` 折进去,跳号就
 *     **整份 `session.get` 重来**(笔 4 换成 `ledger({after})`);重来期间到的同样攒着;
 *  3. **在飞的块**:`part.chunk` 按 (runId, 请求, 块) 进在飞表,按帧推屏;这一块的 `part/end`
 *     (工具参数是 `toolCall/call`)落账时从表里撤下 —— 后端保证一个块的最后一帧先于它的 `part/end`;
 *  4. **又接上了**(流断过):整份重来一次(与旧机器的「连接恢复时核对真相」同一句,笔 4 换成补齐)。
 *
 * ── 这一笔明确不做的(状态里照样有那几格,交空 / 恒等)────────────────────
 * 权限卡(笔 10:`permissions` 恒空表,`respondPermission` 不做事)、重试(笔 7:`regenerate` 恒 false)、
 * 上一页(笔 11:`loadOlder` 恒 false,`hasMoreBefore` 恒 false)、大结果(笔 6:`fetchToolResult` 不做事,
 * `toolResults` 恒空表)、附件(笔 9:带文件的发送当场失败并说一句)。
 */
export interface NextChatMachine extends ChatSource {
  /** 这条会话的一条账本记录(全局流按 `sessionId` 分进来)。 */
  handleRecord: (record: SealedSessionRecord) => void
  /** 这条会话的一帧 `part.chunk`。 */
  handleChunk: (payload: unknown) => void
  /** 全局流断过又接上了:核对真相(整份重来),保留当前内容直到新的那份回来。 */
  handleReconnect: () => void
}

export interface NextChatMachineDeps {
  /** `session` 契约的有类型调用。缺省经 `next-connection.ts`;测试拿假 fetch 喂的 `Transport` 换掉它。 */
  readonly api?: () => Promise<ContractClient<SessionContract>>
  /** 按帧合并的推屏。缺省 `requestAnimationFrame`(没有就退到 16ms 的定时器)。 */
  readonly raf?: (run: () => void) => void
  readonly now?: () => number
}

/** 按了停止、超过这么久还没收尾就说一句(与旧机器同值,只说不做)。 */
export const NEXT_ABORT_SETTLE_MS = 3000

/** 起底 / 重来期间最多攒这么多条记录,再多就丢掉最早的 —— 重来回来的整份里本来就有它们。 */
const PENDING_RECORD_CAP = 1024

const NO_TOOL_RESULT_FETCHES: Readonly<Record<string, 'loading' | 'failed'>> = Object.freeze({})

const defaultRaf: (run: () => void) => void =
  typeof requestAnimationFrame === 'function'
    ? (run) => void requestAnimationFrame(() => run())
    : (run) => void setTimeout(run, 16)

const CHUNK_KINDS = new Set(['text', 'reasoning', 'image', 'tool_input'])

/** `part.chunk` 的载荷(契约 `partChunkSignalSchema` 的形);形不对就交回 undefined。 */
function chunkOf(payload: unknown): (LivePart & { sessionId: string }) | undefined {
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
    ...(tool && typeof tool.id === 'string' && typeof tool.name === 'string' ? { tool: { id: tool.id, name: tool.name } } : {}),
  }
}

const liveKeyOf = (runId: string, requestIndex: number, partIndex: number) => `${runId}:${requestIndex}:${partIndex}`

export function createNextChatMachine(
  sessionId: string,
  registry: ChatRegistryHooks,
  deps: NextChatMachineDeps = {},
): NextChatMachine {
  const api = deps.api ?? (() => nextApi(sessionContract))
  const raf = deps.raf ?? defaultRaf
  const now = deps.now ?? Date.now

  /* ── 这台机器的活状态(不是可渲染状态:屏幕要的是 compose 之后写进 store 的那几格)── */

  /** 折到手的会话;undefined = 还没起过底。 */
  let fold: FoldedSession | undefined
  /** 起底 / 重来那一发在飞。在飞期间到的记录进 `pending`。 */
  let fetching = false
  /** 在飞时又被要了一次(重连):回来之后再来一次。 */
  let refetchAgain = false
  let pending: SealedSessionRecord[] = []
  /** 在飞表:键 `runId:请求:块`。 */
  const live = new Map<string, LivePart>()
  let lastDelta: { messageId: string; at: number } | undefined
  let lastActivity: { messageId: string; at: number } | undefined
  /** 起底 / 重来的防串号闸,也是 `dispose` 作废在飞回调的那一手。 */
  let openSeq = 0
  let opening: Promise<void> | undefined
  let pushScheduled = false
  let entrySeq = 0
  let abortWatch: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const nextEntryId = () => `out-${(entrySeq += 1)}`

  /*
   * store 的工厂里定义、工厂外面用(与旧机器同一个写法):这几口要读上面那堆活状态,而它们的作用域
   * 就在这只函数里。工厂是同步跑完的,所以出了 `createStore` 那一句它一定填好了。
   */
  let internals: {
    load: () => Promise<void>
    onRecord: (record: SealedSessionRecord) => void
    onChunk: (payload: unknown) => void
    onReconnect: () => void
    tearDown: () => void
  } | undefined

  const store = createStore<ChatSourceState>()((set, get) => {
    function compose(): void {
      if (!fold || disposed) return
      const view = foldedView(fold, live.values())
      const activeMessageId = view.activeMessageId
      set({
        status: 'ready',
        error: undefined,
        messages: view.messages,
        activeMessageId,
        // 活性读数只对此刻在跑的那一条成立(与旧机器同一条闸)。
        lastDeltaAt: activeMessageId !== undefined && lastDelta?.messageId === activeMessageId ? lastDelta.at : undefined,
        lastActivityAt: activeMessageId !== undefined && lastActivity?.messageId === activeMessageId ? lastActivity.at : undefined,
        overlay: reconcileOverlay(get().overlay, view.messages),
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
          // 纪律:组合失败永不抛进渲染路径,保持上一份。
        }
      })
    }

    /** 一条记录落了账:它说的那一块不再在飞。 */
    function retireLive(record: SealedSessionRecord): void {
      if (record.type === 'part/end') {
        live.delete(liveKeyOf(record.data.runId, record.data.requestIndex, record.data.partIndex))
      } else if (record.type === 'toolCall/call') {
        for (const [key, part] of live) if (part.kind === 'tool_input' && part.tool?.id === record.data.id) live.delete(key)
      } else if (record.type === 'run/end' || record.type === 'run/rejected') {
        for (const [key, part] of live) if (part.runId === record.data.runId) live.delete(key)
      }
    }

    /**
     * 整份重来之后,在飞表里哪些块其实已经落账了:这一轮已经收场的全撤;还在跑的,按「这次请求已经
     * 落账了几块」撤掉块号更小的(块按块号次序收尾)。断线期间收尾的块不会因此画两遍 —— 正经的
     * 补齐(`inFlight` 带 seq)是笔 4 的事。
     */
    function pruneLiveAgainst(next: FoldedSession): void {
      if (live.size === 0) return
      const runs = new Map(next.messages.filter((m) => m.role === 'assistant').map((m) => [m.id, m]))
      for (const [key, part] of live) {
        const run = runs.get(part.runId)
        if (!run || run.role !== 'assistant') continue
        if (run.status !== 'streaming') {
          live.delete(key)
          continue
        }
        const ended = run.parts.filter((p) => p.requestIndex === part.requestIndex).length
        if (part.partIndex < ended) live.delete(key)
      }
    }

    /** 整份 `session.get`。在飞期间到的记录攒着,回来按 seq 排空;在飞时又被要了一次就回来再来一次。 */
    async function refetch(): Promise<void> {
      if (fetching) {
        refetchAgain = true
        return
      }
      fetching = true
      const token = openSeq
      try {
        const client = await api()
        const got = await client.queries.get({ sessionId })
        if (token !== openSeq || disposed) return
        let next = got
        for (const record of [...pending].sort((a, b) => a.seq - b.seq)) {
          if (record.seq <= next.lastSeq) continue
          // 排空时还接不上:丢掉剩下的,**不**当场再来一次(那会在一份迟到的应答上转圈);
          // 下一条记录到时照样会撞上跳号,那时再整份重来。
          if (record.seq !== next.lastSeq + 1) break
          next = foldRecord(next, record)
          retireLive(record)
        }
        pending = []
        pruneLiveAgainst(next)
        fold = next
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        // 读不到:那句原话上屏,手里那份(若有)留着(律②:错误与旧数据共存)。
        set({ status: 'error', error: messageOf(error) })
      } finally {
        if (token === openSeq && !disposed) {
          fetching = false
          if (refetchAgain) {
            refetchAgain = false
            void refetch()
          }
        }
      }
    }

    async function runLoad(): Promise<void> {
      if (disposed) return
      if (!sessionId) {
        // 没有会话 = 没什么可折的。这台机器恒 idle,屏幕上是那句空态。
        if (get().status === 'idle' && get().messages.length === 0) return
        set({ status: 'idle', error: undefined, messages: [], activeMessageId: undefined, lastDeltaAt: undefined, lastActivityAt: undefined })
        return
      }
      if (fold) return
      const token = openSeq
      if (get().messages.length === 0) set({ status: 'loading', error: undefined })
      await registry.ensureSubscribed()
      if (token !== openSeq || disposed) return
      await refetch()
    }

    /** 起底(幂等;在飞的那一次由所有调用者共享)。首屏的两条边在这里宣布(与旧机器同一处)。 */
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
      if (!fold || fetching) {
        // 起底 / 重来在飞:攒着,回来排空。没人起底(只是被持有着)就不攒 —— 起底时整份里都有。
        if (opening || fetching) {
          pending.push(record)
          if (pending.length > PENDING_RECORD_CAP) pending.shift()
        }
        return
      }
      if (record.seq <= fold.lastSeq) return
      if (record.seq !== fold.lastSeq + 1) {
        pending.push(record)
        void refetch()
        return
      }
      fold = foldRecord(fold, record)
      retireLive(record)
      schedulePush()
      // 「这条会话一轮跑完了」经注册表广播(改动面据此重问一次 git;与旧机器同一处判:只认活着折进来的
      // `run/end`,起底 / 重来时整份里带着的那些不喊)。
      if (record.type === 'run/end') registry.announceRunEnded(sessionId)
    }

    function onChunk(payload: unknown): void {
      if (disposed) return
      const chunk = chunkOf(payload)
      if (!chunk || chunk.sessionId !== sessionId) return
      const key = liveKeyOf(chunk.runId, chunk.requestIndex, chunk.partIndex)
      const held = live.get(key)
      // 不大于已知的丢掉;跳号照收(拼出来少一截,`part/end` 落账时整块换成账本那一份;按 seq 补齐是笔 4)。
      if (held && chunk.seq <= held.seq) return
      live.set(key, {
        runId: chunk.runId,
        requestIndex: chunk.requestIndex,
        partIndex: chunk.partIndex,
        kind: chunk.kind,
        text: (held?.text ?? '') + chunk.text,
        seq: chunk.seq,
        ...(chunk.tool ? { tool: chunk.tool } : held?.tool ? { tool: held.tool } : {}),
      })
      const at = now()
      if (chunk.kind === 'text' || chunk.kind === 'reasoning') lastDelta = { messageId: chunk.runId, at }
      lastActivity = { messageId: chunk.runId, at }
      schedulePush()
    }

    function onReconnect(): void {
      if (disposed || !fold) return
      void refetch()
    }

    /** 真发送 —— 成败都落在那一格 overlay 上,认领由 `reconcileOverlay` 负责(按 `messageId`)。 */
    async function dispatch(entryId: string, text: string, messageId: string | undefined): Promise<void> {
      try {
        const client = await api()
        await client.commands.send({ sessionId, text, ...(messageId ? { messageId } : {}) })
      } catch (error) {
        // 具名错误(`SESSION_NOT_FOUND` …)的 message 就是后端那句原话。
        failEntry(entryId, messageOf(error))
      }
    }

    function failEntry(entryId: string, error: string): void {
      if (disposed) return
      set((prev) => ({
        overlay: prev.overlay.map((entry) =>
          entry.kind === 'pending' && entry.id === entryId ? { ...entry, status: 'failed' as const, error } : entry,
        ),
      }))
      // 兜底的一声(与旧机器同):发失败的那一刻人可能已经切走了,气泡里那条重试条不在眼前。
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
      fetching = false
      refetchAgain = false
      pending = []
      live.clear()
      lastDelta = undefined
      lastActivity = undefined
      pushScheduled = false
    }

    internals = { load, onRecord, onChunk, onReconnect, tearDown }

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

      // 「换当前会话」是注册表的活,不是这台机器的。
      open: (next: string) => registry.openCurrent(next),

      send: (text, attachments = 0, segments, files) => {
        const body = text.trim()
        if (!body && !files?.length) return false
        if (!sessionId) return false
        const entry: PendingSend = {
          id: nextEntryId(),
          kind: 'pending',
          // 这条消息将来在账本上的 id,在这里就铸好:认领拿的就是它(新契约 `session.send` 收 `messageId`)。
          messageId: crypto.randomUUID(),
          text: body,
          ...(segments && segments.length > 0 ? { segments } : {}),
          attachments,
          ...(files?.length ? { files: [...files] } : {}),
          status: 'sending',
          seenUserIds: userMessageIds(get().messages),
        }
        // 号与那条 overlay 同一次 `set`(跟随状态机看到「多了一条」与「这是我发的」是同一帧的事实)。
        set((prev) => ({ overlay: [...prev.overlay, entry], sentTick: prev.sentTick + 1 }))
        if (files?.length) {
          // 附件接新后端是笔 9:这一条当场变失败、说清楚为什么,文件留在 overlay 上,不悄悄丢。
          queueMicrotask(() => failEntry(entry.id, t('chat.nextAttachmentsPending')))
          return true
        }
        void dispatch(entry.id, body, entry.messageId)
        return true
      },

      /**
       * 停止这一轮(停整条会话的所有分支)。没在跑就什么都不做;命令被收下之后壳不动屏幕,收尾由
       * `run/end` 记录负责;超过宽限还没收尾就说一句(只说不做)。发不出去是 error 档。
       */
      abort: () => {
        if (!sessionId || !selectEngineBusy(get())) return
        const focus = get().activeMessageId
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
            if (disposed || get().activeMessageId !== focus) return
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
        if (entry.files?.length) {
          queueMicrotask(() => failEntry(entryId, t('chat.nextAttachmentsPending')))
          return
        }
        // 同一个 `messageId`:上一次既然没到账本,这个位置就还空着。
        void dispatch(entryId, entry.text, entry.messageId)
      },

      // 重试一条已落账的回答是笔 7(`session.retry` + 分支)。
      regenerate: () => false,
      // 权限卡是笔 10。
      respondPermission: () => undefined,
      // 上一页是笔 11(`session.page`)。
      loadOlder: () => false,
      // 大结果是笔 6(`session.toolOutput` / `session.blob`)。
      fetchToolResult: () => undefined,

      dismiss: (entryId) => {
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
    handleReconnect: () => inner.onReconnect(),
    dispose: () => inner.tearDown(),
  }
}
