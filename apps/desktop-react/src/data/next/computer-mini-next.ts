import type { ContractClient } from '@onething/client-next/client-next-client'
import { computerActivitySchema, computerContract, type ComputerActivity, type ComputerContract, type ComputerFrame } from '@onething/contract/computer'
import { sessionContract, type PermissionCard, type SessionContract } from '@onething/contract/session'
import { cursorOf, type Point } from '../../computer-mini/mini-geometry'
import type { NextStream } from './next-stream'

/** 小窗口与授权卡上那一帧读的一步(契约 computer.activity 的形);界面一侧只经这里拿契约类型。 */
export type { ComputerActivity as MiniActivity } from '@onething/contract/computer'

/** 小窗口此刻要画的一切。 */
export interface MiniState {
  /** 谁占着电脑;没人占着时为 null(小窗口还停 3 秒画最后一帧)。 */
  readonly holder: { readonly sessionId: string; readonly app: string | null } | null
  /** 占着电脑的那个会话叫什么(标题栏「来自《…》」);没标题或还没读到为 null。 */
  readonly title: string | null
  readonly activity: ComputerActivity | null
  /** 当前那一帧:编号与能直接放进 `<img>` 的地址。 */
  readonly frame: { readonly id: number; readonly url: string; readonly width: number; readonly height: number } | null
  /** onething 的鼠标在帧上的位置;还不知道时为 null(不画)。 */
  readonly cursor: Point | null
  /** 等你确认的那张授权卡(与会话里的是同一张);没有为 null。 */
  readonly ask: PermissionCard | null
  /** 正在答那张卡 / 正在停止。 */
  readonly busy: 'answering' | 'stopping' | null
}

export const EMPTY_MINI_STATE: MiniState = { holder: null, title: null, activity: null, frame: null, cursor: null, ask: null, busy: null }

/** 电脑操控的三档授权卡;小窗口只替这三种卡出「允许 / 拒绝」。 */
const COMPUTER_EFFECTS = new Set(['computer_view', 'computer_act', 'computer_consequential'])

export interface MiniSourceDeps {
  readonly computer: () => Promise<ContractClient<ComputerContract>>
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
  /** base64 截图 → `<img>` 能用的地址;用完要还(`release`)。 */
  readonly toUrl: (frame: ComputerFrame) => string
  readonly release: (url: string) => void
}

/**
 * 操控小窗口的数据(第三期):跟着信号 computer.activity 一步一步走,每到一张新的帧就用 computer.frame 取一次图;
 * 跟着 computer.status 知道谁占着;等你确认时读那个会话的待答卡,替电脑操控那几种卡出「允许 / 拒绝」。
 * 晚到的旧信号(序号比手上的小)丢掉;断线重连之后用查询对齐一次。
 */
export class MiniSource {
  #state: MiniState = EMPTY_MINI_STATE
  readonly #listeners = new Set<() => void>()
  #offs: Array<() => void> = []
  /** 正在取的那一帧;取回来时已经不是它了就丢掉。 */
  #wantFrame: number | null = null

  constructor(private readonly deps: MiniSourceDeps) {}

  get state(): MiniState {
    return this.#state
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  start(): void {
    if (this.#offs.length > 0) return
    const stream = this.deps.stream()
    this.#offs = [
      stream.onSignal('computer.activity', (payload) => {
        const parsed = computerActivitySchema.safeParse(payload)
        if (parsed.success) this.see(parsed.data)
      }),
      stream.onSignal('computer.status', (payload) => { this.#holderFrom(payload) }),
      stream.onReady(() => { void this.resync() }),
    ]
    void this.resync()
  }

  close(): void {
    for (const off of this.#offs) off()
    this.#offs = []
    if (this.#state.frame) this.deps.release(this.#state.frame.url)
  }

  /** 首读与重连:谁占着、最近那一步。 */
  async resync(): Promise<void> {
    try {
      const computer = await this.deps.computer()
      const [{ status }, { activity }] = await Promise.all([computer.queries.status({}), computer.queries.activity({})])
      this.#setHolder(status.holder === null ? null : { sessionId: status.holder.sessionId, app: status.holder.app })
      if (activity !== null) this.see(activity)
    } catch {
      // 后端还没起来或没装电脑操控:什么都不画,等下一次重连。
    }
  }

  see(activity: ComputerActivity): void {
    const current = this.#state.activity
    if (current !== null && activity.seq <= current.seq) return
    const previous = current !== null && this.#state.cursor !== null ? { app: current.app, point: this.#state.cursor } : null
    this.#set({ activity, cursor: cursorOf(activity, previous), ask: activity.phase === 'asking' ? this.#state.ask : null })
    if (activity.frame !== null && activity.frame !== this.#state.frame?.id && activity.frame !== this.#wantFrame) void this.#loadFrame(activity.frame)
    if (activity.phase === 'asking') void this.#loadAsk(activity)
  }

  /** 「允许 / 拒绝」:答的是会话里那同一张卡,两边哪边先答都行。 */
  async answer(decision: 'allow' | 'deny'): Promise<void> {
    const ask = this.#state.ask
    if (ask === null || this.#state.busy !== null) return
    this.#set({ busy: 'answering' })
    try {
      await (await this.deps.session()).commands.respondPermission({ sessionId: ask.sessionId, requestId: ask.requestId, decision })
      if (this.#state.ask?.requestId === ask.requestId) this.#set({ ask: null })
    } catch {
      // 卡已经在会话里答掉了、或那一轮已经停了:下一步的信号会把小窗口带到对的样子。
    } finally {
      this.#set({ busy: null })
    }
  }

  /** 「停止」:中止占着电脑的那一轮(与标题栏「正在操控」、⌘⇧Esc 同一条路)。 */
  async stop(): Promise<void> {
    const holder = this.#state.holder ?? (this.#state.activity === null ? null : { sessionId: this.#state.activity.sessionId })
    if (holder === null || this.#state.busy !== null) return
    this.#set({ busy: 'stopping' })
    try {
      await (await this.deps.session()).commands.abort({ sessionId: holder.sessionId })
    } catch {
      // 那一轮已经结束:没什么可停的。
    } finally {
      this.#set({ busy: null })
    }
  }

  #holderFrom(payload: unknown): void {
    const { holder, app } = (payload ?? {}) as { holder?: unknown; app?: unknown }
    this.#setHolder(typeof holder === 'string' && holder !== '' ? { sessionId: holder, app: typeof app === 'string' ? app : null } : null)
  }

  #setHolder(holder: MiniState['holder']): void {
    const changed = holder?.sessionId !== this.#state.holder?.sessionId
    this.#set({ holder, ...(changed && holder !== null ? { title: null } : {}) })
    if (changed && holder !== null) void this.#loadTitle(holder.sessionId)
  }

  async #loadFrame(id: number): Promise<void> {
    this.#wantFrame = id
    try {
      const { frame } = await (await this.deps.computer()).queries.frame({ id })
      if (frame === null || this.#wantFrame !== id) return
      const old = this.#state.frame
      this.#set({ frame: { id, url: this.deps.toUrl(frame), width: frame.width, height: frame.height } })
      if (old) this.deps.release(old.url)
    } catch {
      // 帧过期了或后端换了:留着上一帧。
    } finally {
      if (this.#wantFrame === id) this.#wantFrame = null
    }
  }

  async #loadAsk(activity: ComputerActivity): Promise<void> {
    try {
      const cards = await (await this.deps.session()).queries.pendingPermissions({ sessionId: activity.sessionId })
      if (this.#state.activity?.seq !== activity.seq) return
      const card = [...cards].reverse().find((one) => one.effects.some((effect) => COMPUTER_EFFECTS.has(effect))) ?? null
      this.#set({ ask: card })
    } catch {
      this.#set({ ask: null })
    }
  }

  async #loadTitle(sessionId: string): Promise<void> {
    try {
      const page = await (await this.deps.session()).queries.page({ sessionId, limit: 1 })
      if (this.#state.holder?.sessionId === sessionId) this.#set({ title: page.fold.meta.title })
    } catch {
      // 没标题就只写「正在操控 某 app」。
    }
  }

  #set(patch: Partial<MiniState>): void {
    this.#state = { ...this.#state, ...patch }
    for (const listener of [...this.#listeners]) listener()
  }
}

/** 浏览器里把 base64 截图变成 `<img>` 地址:Blob URL,换帧时还掉。 */
export function blobUrlOf(frame: ComputerFrame): string {
  const bytes = Uint8Array.from(atob(frame.data), (char) => char.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: frame.mime }))
}

export function defaultMiniDeps(api: <C extends typeof computerContract | typeof sessionContract>(contract: C) => Promise<ContractClient<C>>, stream: () => Pick<NextStream, 'onSignal' | 'onReady'>): MiniSourceDeps {
  return {
    computer: () => api(computerContract),
    session: () => api(sessionContract),
    stream,
    toUrl: blobUrlOf,
    release: (url) => URL.revokeObjectURL(url),
  }
}
