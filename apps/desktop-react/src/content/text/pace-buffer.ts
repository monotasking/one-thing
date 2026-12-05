/**
 * **节奏缓冲**:把网络片段的突发摊成一条稳定的字符流(正本
 * `docs/streaming-text-2026-11.md` §1)。
 *
 * ── 它解决的是哪件事 ──────────────────────────────────────────────────
 * 模型的一段回答在网络上不是「一个字一个字」到的:一次 coalescer 批里常常整卡
 * 几十上百字一起上屏,下一段又空半秒。屏幕于是「一顿一顿」地长。这里把**已到达
 * 的全文**当作目标,把**已显示的字数**当作游标,每 50ms 结算一次,按估算出的
 * 到达速率往外放字;速率还会按积压量自我调节 —— 积压快见底时减速、积压多时加速,
 * 于是屏幕最多落后到达文字一秒左右(与 ChatGPT 桌面端 `StreamingMarkdown` 的
 * 节奏缓冲同一条算法,逆向记录在 `chatgpt-ui-teardown.html` §2.1)。
 *
 * ── 它不认识 React 也不认识 markdown ──────────────────────────────────
 * 进来的是「全文」,出去的是「全文的一个前缀」。订阅者拿 `getSnapshot` 读前缀,
 * 用 `useSyncExternalStore` 接上就是一次重渲染 —— 于是**缓冲住在渲染层,不住在
 * 解析器里**:`markdownToFrame` 照旧拿一份文本、交一份块,只是那份文本现在来自
 * 这里(消费者是 `content/segments/kinds/rich-text.ts`)。
 *
 * ── 什么时候不缓 ──────────────────────────────────────────────────────
 * 用户选了「减弱动态」/「动效档:无」时**一个字都不该被扣住**:`enabled = false`
 * 时前缀就是全文。判据由消费者给(`usePacedText` 里读 `currentMotionTier()`),
 * 这个类不读 DOM。
 *
 * ── 时钟可注入 ────────────────────────────────────────────────────────
 * 生产用 `performance.now` / `setTimeout` / `requestAnimationFrame`;单测给一份
 * 手动时钟,于是「一秒之后屏幕上有多少字」可以逐帧断言,不必等真时间。
 */

/** 结算节拍。机制常量,不是设计 token:它说的是「多久算一次账」,不是动画时长。 */
export const PACE_TICK_MS = 50
const PACE_TICK_S = PACE_TICK_MS / 1000

/**
 * 到达间隔的下限(秒)。与逆向记录里的 `floor` 同值:默认 10 秒,命中实验时是
 * 0.01 秒。取 10 时速率主要由「上一次的速率」与积压量决定,于是单帧的大突发
 * 不会把速率抬成一帧全放完 —— 那正是这个缓冲要消掉的东西。
 */
export const PACE_FLOOR_S = 10

export interface PaceClock {
  /** 秒。 */
  now(): number
  setTimer(fn: () => void, ms: number): number
  clearTimer(id: number): void
  requestFrame(fn: () => void): number
  cancelFrame(id: number): void
}

function defaultClock(): PaceClock {
  const raf =
    typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), 16) as unknown as number
  const caf =
    typeof cancelAnimationFrame === 'function'
      ? cancelAnimationFrame
      : (id: number) => clearTimeout(id)
  return {
    now: () => performance.now() / 1000,
    setTimer: (fn, ms) => setTimeout(fn, ms) as unknown as number,
    clearTimer: (id) => clearTimeout(id),
    requestFrame: (fn) => raf(fn),
    cancelFrame: (id) => caf(id),
  }
}

/**
 * 前缀切片,**不许把代理对切成两半**。
 *
 * 游标是 UTF-16 下标,而一个 emoji / 扩展区汉字占两个下标。切在中间那一帧,
 * `slice` 的尾巴是半个代理对,浏览器画一个「�」,下一帧又变回真字 —— 一次
 * 肉眼可见的闪。往回让一格是唯一不需要 grapheme 分段的修法(组合字符被切开只是
 * 短暂少一个附标,不产生替换字符)。
 */
export function safeSlice(text: string, length: number): string {
  if (length <= 0) return ''
  if (length >= text.length) return text
  const prev = text.charCodeAt(length - 1)
  const next = text.charCodeAt(length)
  const high = prev >= 0xd800 && prev <= 0xdbff
  const low = next >= 0xdc00 && next <= 0xdfff
  return text.slice(0, high && low ? length - 1 : length)
}

export class PaceBuffer {
  private readonly clock: PaceClock
  private readonly floorS: number
  private readonly listeners = new Set<() => void>()

  /** 权威全文(只增不减,除非换了一份文本)。 */
  private source = ''
  /** 已显示的字数(游标)。 */
  private shown = 0
  private rate = 1
  private lastTarget = 0
  private lastArrival: number | null = null
  private lastDrain: number | null = null
  private carry = 0
  private primed = false
  private enabled = true
  private disposed = false
  private timer: number | null = null
  private frame: number | null = null

  /** `getSnapshot` 的缓存 —— 同一次渲染里必须返回**同一个字符串**。 */
  private cache = ''
  private cacheShown = -1

  constructor(options: { clock?: PaceClock; floorSeconds?: number } = {}) {
    this.clock = options.clock ?? defaultClock()
    this.floorS = options.floorSeconds ?? PACE_FLOOR_S
  }

  /**
   * 新的一帧到达(全文,不是增量)。
   *
   * 第一次调用把当时的文本**当成已经显示完的** —— 切进一条正在流的消息时不该
   * 把屏幕上的字倒回去重放;只有此后长出来的字才排队。文本不以旧文本开头
   * (重试换了内容)时同样整份立即显示。
   */
  arrive(text: string): void {
    /*
     * 被 `dispose` 停下来之后还能被下一次到达**叫醒**。这不是为了真卸载(那时候
     * 不会再有渲染),而是 `<StrictMode>` 在开发构建里会「卸载 → 再挂载」跑一遍
     * effect:清理那一拍调了 `dispose`,紧接着同一棵树还在屏上。永久毒化这一格
     * 会让开发构建里的流式正文从那一刻起再也不动 —— 一条只在 dev 出现的哑。
     */
    this.disposed = false
    if (!this.primed) {
      this.primed = true
      this.setSource(text, true)
      return
    }
    if (text === this.source) return
    if (!text.startsWith(this.source) || !this.enabled) {
      this.setSource(text, true)
      return
    }
    this.source = text
    this.ensureTick()
  }

  /** 开 / 关缓冲。关掉那一刻把余下的字一次放完。 */
  setEnabled(enabled: boolean): void {
    const revived = this.disposed
    this.disposed = false
    if (this.enabled === enabled) {
      // 被 `<StrictMode>` 的假卸载停过一拍:余下的字要接着放(见 `arrive`)。
      if (revived && enabled) this.ensureTick()
      return
    }
    this.enabled = enabled
    if (!enabled) {
      this.shown = this.source.length
      this.lastTarget = this.source.length
      this.stopTimer()
      this.lastDrain = null
      this.carry = 0
      return
    }
    this.ensureTick()
  }

  getSnapshot(): string {
    if (this.cacheShown !== this.shown) {
      this.cache = safeSlice(this.source, this.shown)
      this.cacheShown = this.shown
    }
    return this.cache
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 拆掉:定时器、排着的帧、订阅者一次清空。 */
  dispose(): void {
    this.disposed = true
    this.stopTimer()
    if (this.frame != null) {
      this.clock.cancelFrame(this.frame)
      this.frame = null
    }
    this.listeners.clear()
  }

  private setSource(text: string, showAll: boolean): void {
    this.source = text
    /* 换了源文本:快照缓存作废(长度相同的重试不该拿到上一份的前缀)。 */
    this.cacheShown = -1
    if (showAll || this.shown > text.length) this.shown = text.length
    this.lastTarget = text.length
    if (!this.enabled || showAll) {
      this.shown = text.length
      this.rate = 1
      this.lastArrival = null
      this.lastDrain = null
      this.carry = 0
      this.stopTimer()
      // 换了一份文本 / 缓冲被关掉:屏幕上要看见的是**这一份**,不是旧前缀。
      this.schedulePublish()
      return
    }
    this.ensureTick()
  }

  private ensureTick(): void {
    if (this.disposed || !this.enabled || this.timer != null) return
    // 与逆向记录一致:第一条到达就当场结一次账(这一步只记 lastDrain,不放字),
    // 之后每 50ms 一次。省掉这一次会让开头多等半拍。
    this.tick()
  }

  private readonly tick = (): void => {
    this.timer = null
    if (this.disposed || !this.enabled) return

    const now = this.clock.now()
    const arrived = this.source.length - this.lastTarget
    this.lastTarget = this.source.length
    if (arrived > 0) {
      this.rate =
        this.lastArrival == null
          ? arrived
          : Math.max(
              1,
              (0.1 * arrived) / Math.max(now - this.lastArrival, this.floorS) + 0.9 * this.rate,
            )
      this.lastArrival = now
    }

    const dt = this.lastDrain == null ? 0 : now - this.lastDrain
    this.lastDrain = now
    const backlog = this.source.length - this.shown
    for (let i = 0; i < (dt + this.carry) / PACE_TICK_S; i += 1) {
      // 快见底:减速,让最后几个字不被一把甩完。
      if (backlog !== 0 && backlog < this.rate * 1.5) this.rate = (backlog + this.rate * 1.5) / 2
      // 积压:加速,屏幕别落后到达的文字太远。
      if (backlog > this.rate / 1.2) this.rate = (backlog + this.rate / 1.2) / 2
    }
    this.rate = Math.max(1, this.rate)

    const step = dt * this.rate + this.carry
    const whole = Math.floor(step)
    this.carry = step - whole
    if (whole >= 1) this.shown = Math.min(this.shown + whole, this.source.length)

    if (this.shown >= this.source.length) {
      // 排空:下一批到达时重新起算,不然 `dt` 会把中间的空档算成一整段。
      this.lastDrain = null
      this.carry = 0
    }

    this.schedulePublish()
    if (this.shown < this.source.length) this.timer = this.clock.setTimer(this.tick, PACE_TICK_MS)
  }

  private schedulePublish(): void {
    if (this.frame != null || this.disposed) return
    this.frame = this.clock.requestFrame(() => {
      this.frame = null
      if (this.disposed) return
      const before = this.cache
      const next = this.getSnapshot()
      if (next === before) return
      for (const listener of [...this.listeners]) listener()
    })
  }

  private stopTimer(): void {
    if (this.timer == null) return
    this.clock.clearTimer(this.timer)
    this.timer = null
  }
}
