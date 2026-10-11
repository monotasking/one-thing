import type { RunExecutor } from './session-run.js'

export const EXECUTOR_LIMIT = 2

export class ExecutorRegistry {
  private readonly executors = new Map<string, RunExecutor>()

  constructor(builtin: readonly RunExecutor[]) {
    for (const executor of builtin) this.executors.set(executor.id, executor)
  }

  register(executor: RunExecutor): () => void {
    if (this.executors.has(executor.id)) throw new Error(`执行体 id 重复:${executor.id}`)
    if (this.executors.size >= EXECUTOR_LIMIT) throw new Error(`执行体封顶 ${EXECUTOR_LIMIT} 只(交接 U17),先回到设计表`)
    this.executors.set(executor.id, executor)
    return () => { this.executors.delete(executor.id) }
  }

  get(id: string): RunExecutor {
    const executor = this.executors.get(id)
    if (!executor) throw new Error(`没有登记的执行体:${id}`)
    return executor
  }
}
