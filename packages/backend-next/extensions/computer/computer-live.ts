import type { ExtensionApi } from '@onething/backend-next/extension'
import type { ComputerDriver } from './computer-driver.js'
import type { ComputerLeaseHolder } from './computer-lease.js'

/** 每秒约 5 帧。 */
export const COMPUTER_LIVE_INTERVAL_MS = 200

/** 桌面说「要看」之后这么久没再说,就当它走了(窗关了、崩了),自己停。 */
export const COMPUTER_LIVE_TTL_MS = 5_000

/** 实时帧的长边:操控画面只有几百点宽。 */
export const COMPUTER_LIVE_LONG_EDGE = 960

/** 截帧出错后歇这么久再试:驱动卡住、没权限时不至于每 200 毫秒撞一次。 */
export const COMPUTER_LIVE_BACKOFF_MS = 2_000

/** 一帧最多等这么久;到点这一帧作废,下一帧照常。 */
export const COMPUTER_LIVE_FRAME_TIMEOUT_MS = 3_000

export type ComputerLiveAnswer = { readonly running: boolean; readonly reason: 'off' | 'idle' | 'unsupported' | null }

export interface ComputerLiveDeps {
  readonly clock: ExtensionApi['clock']
  readonly log: ExtensionApi['log']
  /** 设置 computer.liveView。 */
  enabled(): boolean
  /** 谁占着电脑、在操控哪个 app;没人或还不知道 app 时截不了。 */
  holder(): ComputerLeaseHolder | null
  /** 此刻会用的那家驱动;没有可用的驱动时抛。 */
  driver(): Promise<ComputerDriver>
  /** 留下一帧并告诉桌面(computer.live 信号)。 */
  publish(sessionId: string, app: string, shot: NonNullable<Awaited<ReturnType<NonNullable<ComputerDriver['frame']>>>>): void
}

/**
 * **操控画面的实时画面**(第四期,设计选择 6 的「后一期」):桌面上的操控画面开着时,每秒约截 5 帧被操控的那扇窗口。
 *
 * - 谁要看:桌面说 `live on`,并每隔两三秒再说一次;5 秒没再说就停(桌面关了、崩了不会一直截下去),说 `off` 立刻停。
 * - 截什么:占着电脑的那个会话正在操控的那个 app,驱动记着它最近看过哪扇窗口;没人占着就不截。
 * - 怎么截:驱动的 `frame`(只截图、不读无障碍树、不和动作排队);驱动没有这个能力就不截,画面照旧每一步一帧。
 * - 一次只截一帧:上一帧没回来不发下一帧;出错歇 2 秒再试,不让一个卡住的 app 被每 200 毫秒撞一次。
 * - 帧交给 `publish` 留在内存里(和每一步的帧同一条编号),不落盘、不交给模型。
 */
export class ComputerLiveView {
  #wantedUntil = 0
  #cancelTick: (() => void) | null = null
  #inflight = false

  constructor(private readonly deps: ComputerLiveDeps) {}

  /** 桌面说要看 / 不看了。答此刻截不截、不截的话为什么。 */
  async want(on: boolean): Promise<ComputerLiveAnswer> {
    if (!on) {
      this.#wantedUntil = 0
      this.#stop()
      return { running: false, reason: null }
    }
    this.#wantedUntil = this.deps.clock.now() + COMPUTER_LIVE_TTL_MS
    const blocked = await this.#blocked()
    if (blocked !== null) return { running: false, reason: blocked }
    this.#schedule(0)
    return { running: true, reason: null }
  }

  /** 谁占着电脑变了、设置变了:有人要看就接着截(或停)。 */
  poke(): void {
    if (this.#wantedUntil > this.deps.clock.now()) this.#schedule(0)
  }

  dispose(): void {
    this.#wantedUntil = 0
    this.#stop()
  }

  async #blocked(): Promise<ComputerLiveAnswer['reason']> {
    if (!this.deps.enabled()) return 'off'
    const holder = this.deps.holder()
    if (holder === null || holder.app === null) return 'idle'
    try {
      return (await this.deps.driver()).frame === undefined ? 'unsupported' : null
    } catch {
      return 'unsupported'
    }
  }

  #schedule(ms: number): void {
    if (this.#cancelTick !== null) {
      if (ms > 0) return
      this.#cancelTick()
    }
    this.#cancelTick = this.deps.clock.setTimeout(() => {
      this.#cancelTick = null
      void this.#tick()
    }, ms)
  }

  #stop(): void {
    this.#cancelTick?.()
    this.#cancelTick = null
  }

  async #tick(): Promise<void> {
    if (this.#inflight) return
    if (this.deps.clock.now() >= this.#wantedUntil || !this.deps.enabled()) return
    const holder = this.deps.holder()
    if (holder === null || holder.app === null) return
    this.#inflight = true
    let next = COMPUTER_LIVE_INTERVAL_MS
    try {
      const driver = await this.deps.driver()
      if (driver.frame === undefined) return
      const shot = await driver.frame({ sessionId: holder.sessionId, app: holder.app, approved: false, signal: AbortSignal.timeout(COMPUTER_LIVE_FRAME_TIMEOUT_MS) }, { maxLongEdge: COMPUTER_LIVE_LONG_EDGE })
      // 截的这段时间里换了人、换了 app,这一帧就不是现在要看的了。
      const now = this.deps.holder()
      if (shot !== null && now?.sessionId === holder.sessionId && now.app === holder.app) this.deps.publish(holder.sessionId, holder.app, shot)
    } catch (err) {
      next = COMPUTER_LIVE_BACKOFF_MS
      this.deps.log.info('computer live frame failed', { app: holder.app, problem: err instanceof Error ? err.message : String(err) })
    } finally {
      this.#inflight = false
    }
    if (this.deps.clock.now() < this.#wantedUntil) this.#schedule(next)
  }
}
