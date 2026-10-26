import { chooseBackend } from './backends'
import type { TasksBackend } from './tasks-backend'
import { NextTasksBackend } from './next/tasks-next'

/**
 * 「任务」面用哪套实现(接缝 `tasks-backend.ts`)。只有新后端有流程 —— 只交 `next`,旧后端下答 undefined(Dock 瓦那一行 `nextOnly`)。
 * 判据只在 `backends.ts`。
 */
const builtNext: { current?: NextTasksBackend } = {}

const nextTasks = (): TasksBackend => {
  builtNext.current = new NextTasksBackend()
  return builtNext.current
}

export function tasksBackend(): TasksBackend | undefined {
  return chooseBackend({ next: nextTasks })
}

/** **HMR 退役**:复用新后端那一份的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
