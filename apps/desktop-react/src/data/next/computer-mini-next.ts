import type { ContractClient } from '@onething/client-next/client-next-client'
import { computerActivitySchema, computerContract, type ComputerActivity, type ComputerContract, type ComputerFrame, type ComputerFrameGeometry } from '@onething/contract/computer'
import { sessionContract, type PermissionCard, type SessionContract } from '@onething/contract/session'
import { cursorOf, type Point } from '../../computer-mini/mini-geometry'
import type { NextStream } from './next-stream'

/** 小窗口与授权卡上那一帧读的一步(契约 computer.activity 的形);界面一侧只经这里拿契约类型。 */
export type { ComputerActivity as MiniActivity, ComputerFrameGeometry as MiniGeometry } from '@onething/contract/computer'

/** 说一次「要看实时画面」管 5 秒;每隔这么久再说一次。 */
export const MINI_LIVE_RENEW_MS = 2_500

/** 画面上那一帧。编号和每一步的帧、实时帧同一条序列,只增。 */
export interface MiniFrame {
  readonly id: number
  readonly app: string
  readonly url: string
  readonly width: number
  readonly height: number
  /** 这一帧在屏幕上的位置;旧后端不交为 null(那时只有每一步一帧,鼠标只画在它自己那一帧上)。 */
  readonly geometry: ComputerFrameGeometry | null
  /** 实时画面的帧(第四期)。 */
  readonly live: boolean
}

/** 小窗口此刻要画的一切。 */
export interface MiniState {
  /** 谁占着电脑;没人占着时为 null(小窗口还停 3 秒画最后一帧)。 */
  readonly holder: { readonly sessionId: string; readonly app: string | null } | null
  /** 占着电脑的那个会话叫什么(标题栏「来自《…》」);没标题或还没读到为 null。 */
  readonly title: string | null
  readonly activity: ComputerActivity | null
  /** 当前那一帧:编号与能直接放进 `<img>` 的地址。 */
  readonly frame: MiniFrame | null
  /** onething 的鼠标在帧上的位置;还不知道时为 null(不画)。 */
  readonly cursor: Point | null
  /** 等你确认的那张授权卡(与会话里的是同一张);没有为 null。 */
  readonly ask: PermissionCard | null
  /** 正在答那张卡 / 正在停止。 */
  readonly busy: 'answering' | 'stopping' | null
}

export const EMPTY_MINI_STATE: MiniState = { holder: null, title: null, activity: null, frame: null, cursor: null, ask: null, busy: null }

/** 电脑操控的三档授权卡;小窗口只替这三种卡出「允许 / 拒绝」。 */
const COMPUTER_EFFECTS = new Set(['computer_view', 'computer_act', 'computer_consequential', 'computer_foreground'])

export interface MiniSourceDeps {
  readonly computer: () => Promise<ContractClient<ComputerContract>>
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
  /** base64 截图 → `<img>` 能用的地址;用完要还(`release`)。 */
  readonly toUrl: (frame: ComputerFrame) => string
  readonly release: (url: string) => void
  /** 每隔一会儿再说一次「要看实时画面」;缺省用真计时器。 */
  readonly every?: (run: () => void, ms: number) => () => void
}

/**
 * 操控小窗口的数据(第三期):跟着信号 computer.activity 一步一步走,每到一张新的帧就用 computer.frame 取一次图;
 * 跟着 computer.status 知道谁占着;等你确认时读那个会话的待答卡,替电脑操控那几种卡出「允许 / 拒绝」。
 * 晚到的旧信号(序号比手上的小)丢掉;断线重连之后用查询对齐一次。
 *
 * 第四期加实时画面:开着时每 2.5 秒说一次 `computer.live on`(后端 5 秒没听到就停),跟着信号 computer.live 换上更新的一帧。
 * 帧编号只增,所以只换编号更大的那一帧:下一步的 before 指着的是动作那一帧(比手上的实时帧旧),就不往回换,
 * 鼠标照样画 —— 桌面按两帧的几何把它换算到手上这一帧上(`mini-geometry.ts` 的 `reprojector`)。
 */
export class MiniSource {
  #state: MiniState = EMPTY_MINI_STATE
  readonly #listeners = new Set<() => void>()
  #offs: Array<() => void> = []
  #stopRenew: (() => void) | null = null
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
      stream.onSignal('computer.live', (payload) => { this.#seeLive(payload) }),
      stream.onReady(() => {
        void this.resync()
        void this.#wantLive(true)
      }),
    ]
    void this.resync()
    void this.#wantLive(true)
    this.#stopRenew = (this.deps.every ?? realEvery)(() => { void this.#wantLive(true) }, MINI_LIVE_RENEW_MS)
  }

  close(): void {
    const watching = this.#offs.length > 0
    for (const off of this.#offs) off()
    this.#offs = []
    this.#stopRenew?.()
    this.#stopRenew = null
    if (watching) void this.#wantLive(false)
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
    if (activity.frame !== null && this.#newer(activity.frame)) void this.#loadFrame(activity.frame)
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

  /** 比手上那一帧(和正在取的那一帧)都新:编号只增,旧的不往回换。 */
  #newer(id: number): boolean {
    return id > (this.#state.frame?.id ?? 0) && id > (this.#wantFrame ?? 0)
  }

  #seeLive(payload: unknown): void {
    const { frame, sessionId } = (payload ?? {}) as { frame?: unknown; sessionId?: unknown }
    if (typeof frame !== 'number' || typeof sessionId !== 'string') return
    const watching = this.#state.holder?.sessionId ?? this.#state.activity?.sessionId
    if (watching !== undefined && watching !== sessionId) return
    if (this.#newer(frame)) void this.#loadFrame(frame)
  }

  async #wantLive(on: boolean): Promise<void> {
    try {
      await (await this.deps.computer()).commands.live({ on })
    } catch {
      // 旧后端没有这条命令,或后端还没起来:画面照旧每一步一帧。
    }
  }

  async #loadFrame(id: number): Promise<void> {
    this.#wantFrame = id
    try {
      const { frame } = await (await this.deps.computer()).queries.frame({ id })
      if (frame === null || this.#wantFrame !== id) return
      if (this.#state.frame !== null && this.#state.frame.id > id) return
      const old = this.#state.frame
      this.#set({ frame: frameOf(frame, this.deps.toUrl(frame)) })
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

function frameOf(frame: ComputerFrame, url: string): MiniFrame {
  const geometry = frame.origin !== null && frame.pointsPerPixel !== null && frame.pointsPerPixel > 0 ? { origin: frame.origin, pointsPerPixel: frame.pointsPerPixel } : null
  return { id: frame.id, app: frame.app, url, width: frame.width, height: frame.height, geometry, live: frame.live }
}

function realEvery(run: () => void, ms: number): () => void {
  const timer = setInterval(run, ms)
  return () => clearInterval(timer)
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
