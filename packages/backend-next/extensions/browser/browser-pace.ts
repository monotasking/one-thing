/**
 * 替用户出声的动作(发帖、评论、私信、点赞、关注、提交)按站点限速(01-01 用户拍定「做这两件」之二)。
 *
 * 各家平台封号最常见的理由是「短时间里连着出声、间隔整齐、比人快」。所以同一个站点上:
 * - **两次出声之间至少隔一段随机的时间**(`gapMs` 之间取一个),不到就先等;等的时候用户可以停掉这一轮;
 * - **一段时间里出声太多次就停下来问人**(`caps`),这张卡 YOLO 下也问、不能「不再问」,答允许之后那个站点重新计数。
 *
 * 只记在内存里,后端重启就忘;不分会话(封号看的是账号在那个站点上的动作,不是哪条对话发的)。
 */
export interface BrowserPaceRules {
  /** 同一站点两次出声之间的最小间隔,在这两个数之间随机取(毫秒)。 */
  readonly gapMs: readonly [number, number]
  /** 滑动窗口里最多几次;超过任一条就问人。 */
  readonly caps: readonly { readonly windowMs: number; readonly max: number }[]
}

export const BROWSER_PACE_RULES: BrowserPaceRules = {
  gapMs: [6_000, 15_000],
  caps: [
    { windowMs: 10 * 60_000, max: 10 },
    { windowMs: 60 * 60_000, max: 40 },
  ],
}

export interface BrowserPacePlan {
  /** 这一次出声之前还要等多久(毫秒),0 = 不用等。 */
  readonly waitMs: number
  /** 超了哪一条上限;null = 没超。 */
  readonly overCap: { readonly windowMs: number; readonly max: number; readonly count: number } | null
}

export class BrowserPace {
  /** 每个站点最近的出声时刻(算上限用;超过最长窗口的丢掉)。 */
  private readonly done = new Map<string, number[]>()
  /** 每个站点最后一次出声的时刻与为下一次抽好的间隔(算要等多久用;forgive 不清它)。 */
  private readonly last = new Map<string, { readonly at: number; readonly gapMs: number }>()

  constructor(
    private readonly clock: { now(): number },
    private readonly rules: BrowserPaceRules = BROWSER_PACE_RULES,
    private readonly random: () => number = Math.random,
  ) {}

  /** 这一次出声之前:要等多久、有没有超上限。不改状态。 */
  plan(site: string): BrowserPacePlan {
    const now = this.clock.now()
    const last = this.last.get(site)
    const waitMs = last === undefined ? 0 : Math.max(0, last.at + last.gapMs - now)
    const times = this.recent(site, now)
    for (const cap of this.rules.caps) {
      const count = times.filter((at) => at > now - cap.windowMs).length
      if (count >= cap.max) return { waitMs, overCap: { windowMs: cap.windowMs, max: cap.max, count } }
    }
    return { waitMs, overCap: null }
  }

  /** 这一次出声真的发出去了:记一笔,并为下一次抽好间隔。 */
  record(site: string): void {
    const now = this.clock.now()
    this.done.set(site, [...this.recent(site, now), now])
    const [low, high] = this.rules.gapMs
    this.last.set(site, { at: now, gapMs: Math.round(low + (high - low) * this.random()) })
  }

  /** 用户在超上限的卡上答了允许:这个站点的上限重新计数(两次之间的间隔照旧)。 */
  forgive(site: string): void {
    this.done.delete(site)
  }

  private recent(site: string, now: number): number[] {
    const longest = Math.max(0, ...this.rules.caps.map((cap) => cap.windowMs))
    return (this.done.get(site) ?? []).filter((at) => at > now - longest)
  }
}
