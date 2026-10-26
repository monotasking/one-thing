import type { Mutation, Query } from './kernel'

/**
 * **「任务」面的数据层接缝**(10-26)。任务 = 后端说的流程(Job):一张由几步串起来的图跑起来的过程,活得比一轮对话长;有的步要
 * 「等你确认」。只有新后端有这件事(契约 `job`:`list` / `get` / `pause` / `resume` / `cancel` / `confirm`,账本记录经全局流的
 * `job` 帧推来),所以只有一套实现 `next/tasks-next.ts`,由 `tasks-source.ts` 经 `chooseBackend({ next })` 挑;Dock 瓦那一行自述
 * `nextOnly`。
 *
 * 屏幕要的形在这里定(后端的节点 id、节点种类、记录名一律不上屏):
 *  · 一张卡:标题、状态、在等什么(等你确认 / 等外面的事 / 等会话里的进展)、最近更新;
 *  · 详情:按图的先后排好的几步(每步是什么样的一步、走到哪了、产出了什么、在哪条会话里跑)、过程(一条条带时刻的事)。
 */

export type TaskStatus = 'running' | 'waiting' | 'paused' | 'interrupted' | 'completed' | 'failed' | 'cancelled'

/** 在等什么:等你确认 / 等外面的事(定时器到点、消息……)/ 等某条会话里的进展。 */
export type TaskWaitingFor = 'confirm' | 'event' | 'session'

export interface TaskCard {
  readonly id: string
  readonly spaceId: string
  readonly title: string | null
  readonly status: TaskStatus
  /** 状态是 waiting 时在等什么(列表那一发顺带问的;别的状态为 null)。 */
  readonly waitingFor: TaskWaitingFor | null
  readonly updatedAt: number | null
}

/** 一步是什么样的一步。 */
export type TaskStepKind = 'session' | 'model' | 'confirm' | 'event' | 'sessionEvent' | 'branches'

export type TaskStepState = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled' | 'interrupted'

export interface TaskStep {
  /** 图里的节点 id(只当 key 用,不上屏)。 */
  readonly id: string
  readonly kind: TaskStepKind
  readonly state: TaskStepState
  /** 这一步产出的文字(没产出为 null)。 */
  readonly output: string | null
  /** 这一步在哪条会话里跑(没有为 null)。 */
  readonly sessionId: string | null
}

export type TaskEventKind = 'created' | 'stepStarted' | 'stepDone' | 'stepFailed' | 'stepCancelled' | 'stepInterrupted' | 'waiting' | 'woke' | 'paused' | 'resumed' | 'completed' | 'failed' | 'cancelled'

export interface TaskEvent {
  readonly seq: number
  readonly time: number
  readonly kind: TaskEventKind
  /** 第几步(从 1 数;与步无关的为 null)。 */
  readonly step: number | null
  /** 等的是什么(`waiting` 那一条才有)。 */
  readonly waitingFor: TaskWaitingFor | null
  /** 后端写的原因原话(失败、取消、被打断时可能有)。 */
  readonly reason: string | null
}

export interface TaskDetail {
  readonly card: TaskCard
  /** 起这个任务的那张图是哪一种(界面据它找有没有专门的结果视图;没有为 null)。 */
  readonly kind: string | null
  /** 起它时交进去的东西(专门的结果视图读)。 */
  readonly input: unknown
  readonly steps: readonly TaskStep[]
  /** 正在走的那一步(从 1 数;没在走为 null)。 */
  readonly currentStep: number | null
  readonly events: readonly TaskEvent[]
  readonly endedReason: string | null
}

export interface TasksBackend {
  /** 一个工作区的任务,按最近更新排。 */
  list(spaceId: string): Query<readonly TaskCard[]>
  /** 所有工作区里在等你确认的任务(Dock 瓦上那颗点、提醒读它)。 */
  waitingForYou(): Query<readonly TaskCard[]>
  detail(jobId: string): Query<TaskDetail>
  /** 四个动作:忙态格子都是任务 id。失败的原话在 mutation 的 `error`。 */
  readonly pause: Mutation<string, void>
  readonly resume: Mutation<string, void>
  readonly cancel: Mutation<string, void>
  readonly confirm: Mutation<{ readonly jobId: string; readonly note?: string }, void>
}

/** 已经结束的状态(不能再暂停 / 取消)。 */
export function taskEnded(status: TaskStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}
