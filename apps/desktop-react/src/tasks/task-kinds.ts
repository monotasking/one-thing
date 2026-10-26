import type { ComponentType } from 'react'
import type { MessageKey } from '../i18n'
import { translateReviewTask } from './translate-review/translate-review-task'

/**
 * **任务面认得的几种任务**(10-26;「能力自述、别人读表」)。任务面本身(列表、详情、确认、暂停、继续、取消、过程)对每一种任务都一样,
 * 不认识任何一种;一种任务要「从界面新建」或「有自己的结果视图」时,在这里登记一行:它在壳里的模块 + 这一行。
 *  · `kind`:起这种任务的那张图叫什么(后端答的 `workflowId`);详情里据它找结果视图;
 *  · `requires`:要后端挂着哪份契约(没挂就不列、不画);
 *  · `Starter`:「新建」里那一项的表(填完起一个,答任务 id);
 *  · `Result`:详情里步骤上面那一块(这种任务的产物,用它自己的话说)。
 * 今天一行:翻译审校。
 */
export interface TaskStarterProps {
  readonly spaceId: string
  readonly onStarted: (jobId: string) => void
  readonly onCancel: () => void
}

export interface TaskKindSpec {
  readonly kind: string
  readonly requires: string
  readonly titleKey: MessageKey
  readonly Starter?: ComponentType<TaskStarterProps>
  readonly Result?: ComponentType<{ readonly jobId: string; readonly input: unknown }>
}

export const TASK_KINDS: readonly TaskKindSpec[] = [translateReviewTask]

export function taskKindOf(kind: string | null): TaskKindSpec | undefined {
  return kind === null ? undefined : TASK_KINDS.find((one) => one.kind === kind)
}
