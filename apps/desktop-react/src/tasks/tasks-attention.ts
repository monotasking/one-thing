import { tasksBackend } from '../data/tasks-source'
import type { TaskCard } from '../data/tasks-backend'
import { t } from '../i18n'
import { notify, retractNotify } from '../services/notify'
import { TASKS_ITEM_ID } from '../stage/items'
import { setTileDot } from '../stage/tile-dots'
import { openTasks } from './tasks-view'

/**
 * **「有任务在等你确认」让别的界面也知道**(10-26)。连通之后由 `main.tsx` 的启动表起一次(只有新后端有流程:旧后端下数据层答
 * undefined,这里什么都不起):订「所有工作区里在等你确认的任务」那一格 ——
 *  · 有一个以上:Dock 上「任务」那块瓦亮一颗点(`stage/tile-dots.ts`);
 *  · 新出现一个:弹一条提醒「「标题」在等你确认」,带「去确认」(翻到那个任务的详情);
 *  · 不再等了(确认了、拒绝了、取消了):那条提醒收掉(存档里那条照旧在)。
 *
 * 订阅与「见过哪几个」住在这个模块实例上:配 HMR 退役,复用 `stopTaskAttention`。
 */
const state: { off?: () => void; shown: Map<string, string> } = { shown: new Map() }

function titleOf(card: TaskCard): string {
  return card.title ?? t('tasks.untitled')
}

function sync(cards: readonly TaskCard[]): void {
  setTileDot(TASKS_ITEM_ID, cards.length > 0)
  const ids = new Set(cards.map((card) => card.id))
  for (const [id, recordId] of state.shown) {
    if (ids.has(id)) continue
    retractNotify(recordId)
    state.shown.delete(id)
  }
  for (const card of cards) {
    if (state.shown.has(card.id)) continue
    const recordId = notify(
      { level: 'info', source: 'tasks', title: t('tasks.waitingNotice', { title: titleOf(card) }) },
      { action: { label: t('tasks.goConfirm'), onClick: () => openTasks(card.id) } },
    )
    state.shown.set(card.id, recordId)
  }
}

export function startTaskAttention(): void {
  if (state.off) return
  const backend = tasksBackend()
  if (!backend) return
  const query = backend.waitingForYou()
  let last: readonly TaskCard[] | undefined
  const onChange = () => {
    const cards = query.get().data
    if (!cards || cards === last) return
    last = cards
    sync(cards)
  }
  const off = query.subscribe(onChange)
  state.off = off
  void query.ensure()
}

export function stopTaskAttention(): void {
  state.off?.()
  state.off = undefined
  state.shown.clear()
  setTileDot(TASKS_ITEM_ID, false)
}

if (import.meta.hot) import.meta.hot.dispose(stopTaskAttention)
