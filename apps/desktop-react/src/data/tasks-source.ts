import { chooseBackend } from './backends'
import type { TasksBackend } from './tasks-backend'
import { NextTasksBackend } from './next/tasks-next'

const builtNext: { current?: NextTasksBackend } = {}

const nextTasks = (): TasksBackend => {
  builtNext.current = new NextTasksBackend()
  return builtNext.current
}

export function tasksBackend(): TasksBackend | undefined {
  return chooseBackend({ next: nextTasks })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
