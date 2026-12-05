import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract } from '@onething/contract/session'
import { emptyFold, fold, type FoldedMeta } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { PAGE_MAX_LIMIT } from '@onething/contract/shapes'
import { threadsContract, type ThreadRow, type ThreadsContract } from '@onething/contract/threads'
import { workspaceContract, type WorkspaceCodingDir, type WorkspaceContract } from '@onething/contract/workspace'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { getLogger } from '../../services/log'
import { messageOf } from '../kernel'
import type {
  SessionSidebarBackend,
  SessionSidebarState,
  SidebarCard,
  SidebarDir,
  SidebarOutcome,
  SidebarThreadRow,
  SidebarThreadStatus,
} from '../sessions-sidebar'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **新会话列表的新后端实现**(S4-b 笔 5;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6「笔 5」)。
 *
 * ── 卡片怎么来、怎么跟 ─────────────────────────────────────────────────
 *  · **取**:`session.list` 不带空间(列表按当前空间筛是投影的事,换空间不重拉),每页 200;第一页回来就上屏
 *    (`phase: ready`),其余页在浏览器空闲时一页一页补(`complete` 那一格);
 *  · **跟**:全局流上每一条账本记录,按这张卡的 `lastSeq` 判 —— 不大于就丢,接上就用契约 `fold` 折出新的卡片元数据
 *    (与后端 `session-index.ts` **同一个函数**,所以卡片的标题、置顶、归档、工作目录、最近活动与后端答的逐格相同),
 *    跳号就在合并窗里整表重拉一次。不认识的会话:`session/created` 就地折成一张新卡;别的记录在拉齐之前不管
 *    (翻到它那一页时自然带上),拉齐之后整表重拉。改名 / 置顶这类卡片记录因此**不再整表重拉**(旧树那条判据是
 *    整表重拉,`session-list-next.ts`);
 *  · **补齐**:流断过又接上(`ready` 且不是第一次)→ 卡片、目录清单、各项目的看板全部重拉一遍。重拉期间推来的记录
 *    照折,重拉回来时谁的 `lastSeq` 大用谁。
 *
 * ── 目录清单与线程状态 ─────────────────────────────────────────────────
 *  · `workspace.codingDirs` 按空间问(清单是后端算的:手动加的 + 有会话的 − 隐藏的,隐藏只有后端知道),所以凡是
 *    可能让清单变的记录(编程 / 项目会话的建、换目录、归档、删)都在合并窗里重拉一次;手动加 / 移除答的就是整份清单;
 *  · 项目那一行亮不亮点:每个项目第一次出现时问一次 `threads.board`,之后跟 `threads.status` 信号。
 *
 * 写路(改名 / 置顶 / 归档 / 删 / 换目录 / 加目录 / 移除目录)成功后**就地**改那一格(律①),推送随后到的同一条记录
 * 按 seq 判是恒等。失败交回 `{code, message}`,转人话是界面的事。
 */

export interface NextSessionSidebarDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
  readonly threads: () => Promise<ContractClient<ThreadsContract>>
  readonly stream: () => NextStream
  /** 「浏览器空闲时跑一下」(补页用)。缺省 `requestIdleCallback`,没有就退到下一个宏任务。 */
  readonly idle: (run: () => void) => void
  /** 合并窗(整表重拉 / 目录清单重拉),毫秒。 */
  readonly refetchWindowMs: number
  readonly dirsWindowMs: number
}

const DEFAULT_DEPS: NextSessionSidebarDeps = {
  session: () => nextApi(sessionContract),
  workspace: () => nextApi(workspaceContract),
  threads: () => nextApi(threadsContract),
  stream: nextStream,
  idle: (run) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: 1000 })
    else setTimeout(run, 0)
  },
  refetchWindowMs: 1000,
  dirsWindowMs: 150,
}

const log = getLogger('next.session-sidebar')

const THREAD_STATUSES: ReadonlySet<string> = new Set<SidebarThreadStatus>([
  'running',
  'waiting-approval',
  'blocked',
  'completed',
  'failed',
  'idle',
])

/** 会让编程目录清单变的记录(其余记录不碰清单)。 */
const DIR_RECORDS: ReadonlySet<string> = new Set([
  'session/created',
  'session/workdir-changed',
  'session/archived',
  'session/deleted',
])

/**
 * 路径按绝对路径**字面**归一:去掉重复的 `/`、`.` 段与结尾的 `/`,`..` 往上收一段;不解符号链接。与后端目录清单的
 * 归一(`path.resolve`)同一条,所以 `/a/b/` 与 `/a/b` 落进同一组。不是绝对路径的原样交回(只去掉首尾空白)。
 */
export function normalizeDirPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/')) return trimmed
  const out: string[] = []
  for (const part of trimmed.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

/** 后端的卡片 → 列表认的卡片。纯函数。 */
export function sidebarCardOf(card: SessionCard): SidebarCard {
  return {
    id: card.id,
    kind: card.kind,
    spaceId: card.spaceId,
    title: card.title,
    workdir: card.workdir === null ? null : normalizeDirPath(card.workdir),
    parentId: card.parentSessionId,
    ordinal: card.ordinal,
    pinned: card.pinned,
    archived: card.archived,
    providerId: card.lastProviderId ?? card.providerId,
    modelId: card.lastModelId ?? card.modelId,
    channel: card.channel !== null,
    createdAt: card.createdAt ?? 0,
    updatedAt: card.updatedAt ?? card.createdAt ?? 0,
    /* 没发过消息就是 null —— 排序按 `createdAt` 兜底,分组按「今天」兜底。 */
    lastUserMessageAt: card.lastUserMessageAt ?? null,
    lastSeq: card.lastSeq,
  }
}

function cardOfMeta(meta: FoldedMeta, lastSeq: number, previous: SidebarCard | undefined): SidebarCard {
  return {
    id: meta.id,
    kind: meta.kind,
    spaceId: meta.spaceId,
    title: meta.title,
    workdir: meta.workdir === null ? null : normalizeDirPath(meta.workdir),
    parentId: meta.parentSessionId ?? null,
    ordinal: meta.ordinal ?? previous?.ordinal ?? null,
    pinned: meta.pinned,
    archived: meta.archived,
    providerId: meta.providerId ?? previous?.providerId ?? null,
    modelId: meta.modelId ?? previous?.modelId ?? null,
    channel: meta.channel !== undefined || (previous?.channel ?? false),
    createdAt: meta.createdAt ?? previous?.createdAt ?? 0,
    updatedAt: meta.updatedAt ?? previous?.updatedAt ?? 0,
    lastUserMessageAt: meta.lastUserMessageAt ?? previous?.lastUserMessageAt ?? null,
    lastSeq,
  }
}

/**
 * 一条账本记录折进一张卡片(或折出一张新卡)。**契约的 `fold`**,与后端 `session-index.ts` 的 `update` 同一个函数:
 * 元数据的每一格怎么变、最近活动取哪个时刻,两边不会说不一样的话。纯函数。
 */
export function foldSidebarCard(card: SidebarCard | undefined, sessionId: string, record: SealedSessionRecord): SidebarCard {
  const base = emptyFold(sessionId)
  const meta: FoldedMeta = card
    ? {
        ...base.meta,
        kind: card.kind,
        spaceId: card.spaceId,
        title: card.title,
        workdir: card.workdir,
        ...(card.parentId === null ? {} : { parentSessionId: card.parentId }),
        ...(card.ordinal === null ? {} : { ordinal: card.ordinal }),
        pinned: card.pinned,
        archived: card.archived,
        providerId: card.providerId ?? null,
        modelId: card.modelId ?? null,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
      }
    : base.meta
  const folded = cardOfMeta(fold({ ...base, meta }, record).meta, record.seq, card)
  return record.type === 'run/start'
    ? { ...folded, providerId: record.data.providerId, modelId: record.data.modelId }
    : folded
}

function dirOf(item: WorkspaceCodingDir): SidebarDir {
  return { path: normalizeDirPath(item.path), addedAt: item.addedAt, activeAt: item.activeAt }
}

function failureOf(error: unknown): SidebarOutcome {
  return { ok: false, code: error instanceof ContractError ? error.code : null, message: messageOf(error) }
}

function threadSignalOf(payload: unknown): { projectId: string; threadId: string; status: SidebarThreadStatus; reason: string | null } | null {
  if (typeof payload !== 'object' || payload === null) return null
  const { projectId, threadId, status, reason } = payload as Record<string, unknown>
  if (typeof projectId !== 'string' || typeof threadId !== 'string' || typeof status !== 'string') return null
  if (!THREAD_STATUSES.has(status)) return null
  return { projectId, threadId, status: status as SidebarThreadStatus, reason: typeof reason === 'string' ? reason : null }
}

/** 后端看板的一行 → 壳认的一行。纯函数。 */
export function threadRowOf(row: ThreadRow): SidebarThreadRow {
  return {
    id: row.id,
    ordinal: row.ordinal,
    title: row.title,
    status: row.status,
    reason: row.reason ?? null,
    summary: row.summary ?? null,
    since: row.since,
  }
}

/**
 * 一个 `threads.status` 信号就地改那一行(纯函数):状态与原因照信号;卡住 / 完成的起始时刻先记成「此刻」(声明就是此刻
 * 落账的,随后重拉的看板会给准数),别的状态没有起始时刻;摘要只在完成时留着。没有这一行(线程第一次被看到)就照
 * 卡片现折一行。
 */
export function patchThreadRow(
  row: SidebarThreadRow | undefined,
  signal: { threadId: string; status: SidebarThreadStatus; reason: string | null },
  card: SidebarCard | undefined,
  now: number,
): SidebarThreadRow {
  const declared = signal.status === 'blocked' || signal.status === 'completed'
  return {
    id: signal.threadId,
    ordinal: row?.ordinal ?? card?.ordinal ?? 0,
    title: row?.title ?? card?.title ?? null,
    status: signal.status,
    reason: signal.status === 'blocked' || signal.status === 'failed' ? signal.reason : null,
    summary: signal.status === 'completed' ? (row?.summary ?? null) : null,
    since: declared ? (row?.status === signal.status ? row.since : now) : null,
  }
}

const INITIAL_STATE: SessionSidebarState = {
  phase: 'initial',
  complete: false,
  error: null,
  cards: new Map(),
  dirs: null,
  threads: new Map(),
}

export class NextSessionSidebar implements SessionSidebarBackend {
  readonly store: StoreApi<SessionSidebarState> = createStore<SessionSidebarState>(() => INITIAL_STATE)
  readonly #deps: NextSessionSidebarDeps
  #started = false
  #offs: Array<() => void> = []
  /** 此刻在跑的那一趟取数(初载或整表重拉);同一时刻只跑一趟,期间再要重拉就排在它后面。 */
  #loading: Promise<void> | null = null
  #reloadQueued = false
  /** 一趟整表重拉期间被推送碰过的会话(重拉回来时它们以手上的为准,除非页里的更新)。 */
  #touched: Set<string> | null = null
  /** 同一趟重拉期间被删掉的会话。 */
  #gone: Set<string> | null = null
  #refetchTimer: ReturnType<typeof setTimeout> | null = null
  #dirsTimer: ReturnType<typeof setTimeout> | null = null
  #spaceId: string | null = null
  /** 问过看板的项目(每个项目只问一次;补齐时清空重问)。 */
  #boards = new Set<string>()
  /** 要重拉看板的项目(信号就地改完之后,合并窗里重拉一次补准起始时刻与摘要)。 */
  #boardTimers = new Map<string, ReturnType<typeof setTimeout>>()
  #disposed = false

  constructor(deps: Partial<NextSessionSidebarDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  start(): void {
    if (this.#started || this.#disposed) return
    this.#started = true
    const stream = this.#deps.stream()
    this.#offs.push(
      stream.onRecord((sessionId, record) => this.#onRecord(sessionId, record)),
      stream.onSignal('threads.status', (payload) => this.#onThreadStatus(payload)),
      stream.onReady(({ first }) => {
        if (!first) this.#resync()
      }),
    )
    void this.#load('initial')
  }

  watchSpace(spaceId: string): void {
    if (this.#spaceId === spaceId) return
    this.#spaceId = spaceId
    // 换了空间:上一个空间的清单不能留在屏上(那些目录组会冒出来、下面一行都没有)。
    if (this.store.getState().dirs?.spaceId !== spaceId) this.store.setState({ dirs: null })
    void this.#fetchDirs()
  }

  refreshDirs(): void {
    if (this.#dirsTimer !== null) return
    this.#dirsTimer = setTimeout(() => {
      this.#dirsTimer = null
      void this.#fetchDirs()
    }, this.#deps.dirsWindowMs)
  }

  /** 收掉订阅与计时器(HMR 换掉这一份时;测试)。 */
  dispose(): void {
    this.#disposed = true
    for (const off of this.#offs.splice(0)) off()
    if (this.#refetchTimer !== null) clearTimeout(this.#refetchTimer)
    if (this.#dirsTimer !== null) clearTimeout(this.#dirsTimer)
    for (const timer of this.#boardTimers.values()) clearTimeout(timer)
    this.#boardTimers.clear()
    this.#refetchTimer = null
    this.#dirsTimer = null
  }

  /* ── 写 ─────────────────────────────────────────────────────────────── */

  async rename(sessionId: string, title: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.rename({ sessionId, title })
      this.#patch(sessionId, (card) => ({ ...card, title: done.title }))
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async setPinned(sessionId: string, pinned: boolean): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.pin({ sessionId, pinned })
      this.#patch(sessionId, (card) => ({ ...card, pinned: done.pinned }))
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async setArchived(sessionId: string, archived: boolean): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.archive({ sessionId, archived })
      this.#patch(sessionId, (card) => ({ ...card, archived: done.archived }))
      this.refreshDirs()
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async remove(sessionId: string): Promise<SidebarOutcome> {
    try {
      await (await this.#deps.session()).commands.delete({ sessionId })
      this.#drop(sessionId)
      this.refreshDirs()
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async setWorkdir(sessionId: string, workdir: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.setWorkdir({ sessionId, workdir })
      this.#patch(sessionId, (card) => ({ ...card, workdir: normalizeDirPath(done.workdir) }))
      this.refreshDirs()
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async addDir(spaceId: string, path: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.workspace()).commands.addCodingDir({ spaceId, path })
      this.#setDirs(spaceId, done.items)
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async removeDir(spaceId: string, path: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.workspace()).commands.removeCodingDir({ spaceId, path })
      this.#setDirs(spaceId, done.items)
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  /* ── 取 ─────────────────────────────────────────────────────────────── */

  /**
   * 拉一遍卡片。`initial`:第一页回来就上屏,其余页空闲时补、来一页并一页;`resync`:所有页收齐了再整份换上
   * (重拉期间屏上那一份不动,不会一页一页地「先少后多」)。同一时刻只跑一趟,期间再要就排一趟在后面。
   */
  #load(mode: 'initial' | 'resync'): Promise<void> {
    if (this.#loading) {
      this.#reloadQueued = true
      return this.#loading
    }
    const run = (mode === 'initial' ? this.#loadIncrementally() : this.#loadWhole()).finally(() => {
      this.#loading = null
      if (this.#reloadQueued && !this.#disposed) {
        this.#reloadQueued = false
        void this.#load('resync')
      }
    })
    this.#loading = run
    return run
  }

  async #loadIncrementally(): Promise<void> {
    let cursor: string | undefined
    try {
      const api = await this.#deps.session()
      const first = await api.queries.list({ limit: PAGE_MAX_LIMIT })
      this.#mergePage(first.items)
      cursor = first.nextCursor ?? undefined
      this.store.setState({ phase: 'ready', error: null, complete: cursor === undefined })
      while (cursor !== undefined && !this.#disposed) {
        await new Promise<void>((resolve) => this.#deps.idle(resolve))
        const page = await api.queries.list({ limit: PAGE_MAX_LIMIT, cursor })
        this.#mergePage(page.items)
        cursor = page.nextCursor ?? undefined
      }
      if (!this.#disposed) this.store.setState({ complete: true })
    } catch (error) {
      log.warn('session.list failed', messageOf(error))
      this.store.setState({ error: messageOf(error) })
    }
  }

  async #loadWhole(): Promise<void> {
    this.#touched = new Set()
    this.#gone = new Set()
    try {
      const api = await this.#deps.session()
      const fresh: SessionCard[] = []
      let cursor: string | undefined
      do {
        const page = await api.queries.list({ limit: PAGE_MAX_LIMIT, ...(cursor === undefined ? {} : { cursor }) })
        fresh.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor !== undefined && !this.#disposed)
      const current = this.store.getState().cards
      const touched = this.#touched
      const gone = this.#gone
      const next = new Map<string, SidebarCard>()
      for (const raw of fresh) {
        const card = sidebarCardOf(raw)
        // 页是删之前拉的:重拉期间推来的删除算数,不许把它从页里捡回来。
        if (gone.has(card.id)) continue
        const mine = current.get(card.id)
        next.set(card.id, mine && touched.has(card.id) && mine.lastSeq > card.lastSeq ? mine : card)
      }
      // 重拉期间新建出来的(页里还没有它):以手上的为准。
      for (const id of touched) {
        const mine = current.get(id)
        if (mine && !next.has(id)) next.set(id, mine)
      }
      this.store.setState({ cards: next, phase: 'ready', complete: true, error: null })
      this.#askBoards(next)
    } catch (error) {
      log.warn('session.list (resync) failed', messageOf(error))
      this.store.setState({ error: messageOf(error) })
    } finally {
      this.#touched = null
      this.#gone = null
    }
  }

  /** 一页并进手上那一份:谁的 `lastSeq` 大用谁(页可能比推送旧,也可能比推送新)。 */
  #mergePage(items: readonly SessionCard[]): void {
    const next = new Map(this.store.getState().cards)
    let changed = false
    for (const raw of items) {
      const card = sidebarCardOf(raw)
      const mine = next.get(card.id)
      if (mine && mine.lastSeq >= card.lastSeq) continue
      next.set(card.id, card)
      changed = true
    }
    if (changed) this.store.setState({ cards: next })
    this.#askBoards(next)
  }

  async #fetchDirs(): Promise<void> {
    const spaceId = this.#spaceId
    if (spaceId === null) return
    try {
      const done = await (await this.#deps.workspace()).queries.codingDirs({ spaceId })
      this.#setDirs(spaceId, done.items)
    } catch (error) {
      log.warn('workspace.codingDirs failed', messageOf(error))
    }
  }

  #setDirs(spaceId: string, items: readonly WorkspaceCodingDir[]): void {
    // 晚到的旧空间那一份不许盖掉当前空间的。
    if (spaceId !== this.#spaceId) return
    this.store.setState({ dirs: { spaceId, items: items.map(dirOf) } })
  }

  /** 没问过看板的项目各问一次。 */
  #askBoards(cards: ReadonlyMap<string, SidebarCard>): void {
    for (const card of cards.values()) {
      if (card.kind !== 'project' || this.#boards.has(card.id)) continue
      this.#boards.add(card.id)
      void this.#fetchBoard(card.id)
    }
  }

  async #fetchBoard(projectId: string): Promise<void> {
    try {
      const board = await (await this.#deps.threads()).queries.board({ sessionId: projectId })
      const rows = new Map<string, SidebarThreadRow>()
      for (const row of board.threads) rows.set(row.id, threadRowOf(row))
      const threads = new Map(this.store.getState().threads)
      threads.set(projectId, rows)
      this.store.setState({ threads })
    } catch (error) {
      // 问不到就当没有线程在要人处理(不亮点);下一次补齐会再问。
      this.#boards.delete(projectId)
      log.warn('threads.board failed', messageOf(error))
    }
  }

  /** 流断过又接上:卡片、目录清单、看板都重来一遍。 */
  #resync(): void {
    this.#boards.clear()
    void this.#load('resync')
    void this.#fetchDirs()
  }

  /** 合并窗里重拉一个项目的看板(信号之后补准时刻与摘要;线程建 / 改名之后补标题)。 */
  #scheduleBoard(projectId: string): void {
    if (this.#boardTimers.has(projectId) || this.#disposed) return
    this.#boardTimers.set(
      projectId,
      setTimeout(() => {
        this.#boardTimers.delete(projectId)
        void this.#fetchBoard(projectId)
      }, this.#deps.dirsWindowMs),
    )
  }

  #scheduleRefetch(): void {
    if (this.#refetchTimer !== null) return
    this.#refetchTimer = setTimeout(() => {
      this.#refetchTimer = null
      void this.#load('resync')
    }, this.#deps.refetchWindowMs)
  }

  /* ── 推送 ──────────────────────────────────────────────────────────── */

  #onRecord(sessionId: string, record: SealedSessionRecord): void {
    if (!sessionId) return
    this.#touched?.add(sessionId)
    const state = this.store.getState()
    const card = state.cards.get(sessionId)
    if (record.type === 'session/deleted') {
      if (card) this.#drop(sessionId)
      this.refreshDirs()
      return
    }
    if (!card) {
      if (record.type === 'session/created') {
        const created = foldSidebarCard(undefined, sessionId, record)
        this.#setCard(created)
        if (created.kind === 'project') this.#askBoards(new Map([[created.id, created]]))
        if (created.parentId !== null) this.#scheduleBoard(created.parentId)
        if (created.parentId === null && created.kind !== 'chat') this.refreshDirs()
        return
      }
      // 不认识的会话:还在补页就等那一页带上它;拉齐了才说明手上那一份漏了,整表重拉。
      if (state.complete) this.#scheduleRefetch()
      return
    }
    if (record.seq <= card.lastSeq) return
    if (record.seq > card.lastSeq + 1) this.#scheduleRefetch()
    this.#setCard(foldSidebarCard(card, sessionId, record))
    if (DIR_RECORDS.has(record.type) && card.kind !== 'chat' && card.parentId === null) this.refreshDirs()
    // 线程改了名:看板那一行的标题跟着(重拉那个项目的看板,一并对齐别的格)。
    if (card.parentId !== null && record.type === 'session/renamed') this.#scheduleBoard(card.parentId)
  }

  #onThreadStatus(payload: unknown): void {
    const signal = threadSignalOf(payload)
    if (!signal) return
    const state = this.store.getState()
    const before = state.threads.get(signal.projectId)
    const row = before?.get(signal.threadId)
    if (!row || row.status !== signal.status || row.reason !== signal.reason) {
      const rows = new Map(before ?? [])
      rows.set(signal.threadId, patchThreadRow(row, signal, state.cards.get(signal.threadId), Date.now()))
      const threads = new Map(state.threads)
      threads.set(signal.projectId, rows)
      this.store.setState({ threads })
    }
    this.#scheduleBoard(signal.projectId)
  }

  /* ── 就地改 ─────────────────────────────────────────────────────────── */

  #setCard(card: SidebarCard): void {
    const cards = new Map(this.store.getState().cards)
    cards.set(card.id, card)
    this.store.setState({ cards })
  }

  #patch(sessionId: string, next: (card: SidebarCard) => SidebarCard): void {
    const card = this.store.getState().cards.get(sessionId)
    if (card) this.#setCard(next(card))
  }

  /** 摘掉一张卡;是线程就把它从项目的状态表里拿掉(它不再让项目亮点),是项目就连它的状态表一起摘。 */
  #drop(sessionId: string): void {
    const state = this.store.getState()
    const card = state.cards.get(sessionId)
    this.#gone?.add(sessionId)
    const cards = new Map(state.cards)
    cards.delete(sessionId)
    let threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>> = state.threads
    if (card?.parentId && threads.get(card.parentId)?.has(sessionId)) {
      const statuses = new Map(threads.get(card.parentId))
      statuses.delete(sessionId)
      const next = new Map(threads)
      next.set(card.parentId, statuses)
      threads = next
    }
    if (card?.kind === 'project' && threads.has(sessionId)) {
      const next = new Map(threads)
      next.delete(sessionId)
      threads = next
    }
    this.store.setState({ cards, threads })
  }
}
