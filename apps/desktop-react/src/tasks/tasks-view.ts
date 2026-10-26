import { create } from 'zustand'
import { TASKS_ITEM_ID } from '../stage/items'
import { panelRef } from '../stage/panel-ref'
import { useStageStore } from '../stage/store'

/**
 * **任务面此刻在看哪一屏**(10-26):列表 / 某个任务的详情 / 新建某一种任务的表。三屏是这块面里的本地事实,放在一只 store 里是因为
 * 别处要能把它翻到某个任务上(Dock 那颗点对应的提醒「去确认」、聊天里将来的入口),与设置页的深链口同一个形(`openTasks`)。
 * 不进持久化:重开这块面落在列表。
 *
 * 寿命是这个进程的(不订推送、不起计时器),热更时旧实例连同订阅表一起丢掉 —— 不需要 HMR dispose。
 */
export type TasksScreen = { readonly kind: 'list' } | { readonly kind: 'detail'; readonly jobId: string } | { readonly kind: 'start'; readonly taskKind: string }

interface TasksViewState {
  readonly screen: TasksScreen
  /** 从哪一行进的详情(回列表时焦点落回它)。 */
  readonly cameFrom: string | null
}

export const useTasksView = create<TasksViewState>(() => ({ screen: { kind: 'list' }, cameFrom: null }))

export function showTasksScreen(screen: TasksScreen): void {
  useTasksView.setState((state) => ({ screen, cameFrom: screen.kind === 'detail' ? screen.jobId : state.cameFrom }))
}

/** 把任务面开出来(开着不收),给了任务 id 就翻到它的详情。 */
export function openTasks(jobId?: string): void {
  if (jobId !== undefined) showTasksScreen({ kind: 'detail', jobId })
  const stage = useStageStore.getState()
  if (stage.summonRef(panelRef(TASKS_ITEM_ID), 'reveal') === null) stage.summonItem(TASKS_ITEM_ID)
}
