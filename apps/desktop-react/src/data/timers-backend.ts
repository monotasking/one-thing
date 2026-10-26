import type { Mutation, Query } from './kernel'

/**
 * **定时器的数据层接缝**(10-26;任务面「定时」那一节读、扩展页「定时器」详情读写)。只有新后端有定时器(扩展 timer:契约 `timer.list`
 * 答每条的下次到点与问题;设置 `timer` 那一节的 `timers` 是用户写的那张表,按工作区分),所以只有一套实现 `next/timers-next.ts`,
 * 由 `timers-source.ts` 经 `chooseBackend({ next })` 挑。
 */

/** 设置里的一条定时器。`workflow` / `input`(到点起哪个流程、交什么进去)界面不改,原样带着写回去。 */
export interface TimerEntry {
  readonly id: string
  readonly cron: string
  readonly timezone?: string
  readonly workflow?: unknown
  readonly input?: Readonly<Record<string, unknown>>
}

export interface TimerView {
  readonly id: string
  readonly cron: string
  readonly timezone: string | null
  /** 下次到点(毫秒时间戳;有问题或一年内不会到点为 null)。 */
  readonly nextAt: number | null
  /** 有问题时的原话(写法认不出、时区不认识、名字重复……)。 */
  readonly problems: readonly string[]
  /** 到点时起一个流程(的标题;没配为 null,配了没标题为空串)。 */
  readonly workflowTitle: string | null
}

export interface TimersBackend {
  /** 一个工作区的定时器:设置里的表 × 后端算的下次到点。 */
  timers(spaceId: string): Query<readonly TimerView[]>
  /** 整张表写回(一个工作区一份)。忙态格子是工作区 id。 */
  readonly save: Mutation<{ readonly spaceId: string; readonly entries: readonly TimerEntry[] }, void>
  /** 设置里那张原表(编辑时照它改,`workflow` / `input` 原样带回去)。 */
  entries(spaceId: string): Promise<readonly TimerEntry[]>
}
