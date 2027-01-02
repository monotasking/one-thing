import type { TaskCard, TaskEvent, TaskStepKind, TaskStepState } from '../data/tasks-backend'
import type { MessageKey, TFn } from '../i18n'
import type { StatusDotTone } from '../ui/StatusDot'

/**
 * 任务面的几句话与几颗点(纯函数,无 React)。后端的状态名、节点种类、记录名都在这里换成人话;界面上不出现它们。
 */

export function statusKey(card: Pick<TaskCard, 'status' | 'waitingFor'>): MessageKey {
  if (card.status === 'waiting') return card.waitingFor === 'confirm' ? 'tasks.status.waitingConfirm' : 'tasks.status.waiting'
  return `tasks.status.${card.status}`
}

export function statusTone(card: Pick<TaskCard, 'status' | 'waitingFor'>): StatusDotTone {
  switch (card.status) {
    case 'running':
      return 'info'
    case 'waiting':
      return card.waitingFor === 'confirm' ? 'warn' : 'idle'
    case 'paused':
      return 'idle'
    case 'interrupted':
      return 'warn'
    case 'completed':
      return 'ok'
    case 'failed':
      return 'bad'
    case 'cancelled':
      return 'off'
  }
}

export function stepKindKey(kind: TaskStepKind): MessageKey {
  return `tasks.step.${kind}`
}

export function stepStateKey(state: TaskStepState): MessageKey {
  return `tasks.stepState.${state}`
}

export function stepStateTone(state: TaskStepState): StatusDotTone {
  switch (state) {
    case 'done':
      return 'ok'
    case 'running':
      return 'info'
    case 'waiting':
      return 'warn'
    case 'failed':
      return 'bad'
    case 'interrupted':
      return 'warn'
    case 'cancelled':
    case 'pending':
      return 'off'
  }
}

/** 过程里的一条:一句话(原因原话另给)。 */
export function eventSentence(t: TFn, event: TaskEvent): string {
  const step = event.step ?? 0
  switch (event.kind) {
    case 'waiting':
      return t(`tasks.event.waiting.${event.waitingFor ?? 'event'}`)
    case 'stepStarted':
    case 'stepDone':
    case 'stepFailed':
    case 'stepCancelled':
    case 'stepInterrupted':
      return t(`tasks.event.${event.kind}`, { step })
    default:
      return t(`tasks.event.${event.kind}`)
  }
}

export function titleOf(t: TFn, card: Pick<TaskCard, 'id' | 'title'>): string {
  return card.title?.trim() || t('tasks.byId', { id: card.id.slice(0, 8) })
}
