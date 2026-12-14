import { ContractError } from '@onething/contract/contract-define'
import type { TaskDescription, TaskRow, TaskState } from '@onething/contract/task'

export interface TaskProgram {
  readonly id: string
  rows(): Promise<readonly TaskRow[]>
  describe(taskId: string): Promise<TaskDescription | null>
}

export interface TaskFilter {
  readonly spaceId?: string
  readonly parentId?: string
  readonly state?: TaskState
}

export class TaskTable {
  private readonly programs = new Map<string, TaskProgram>()

  register(program: TaskProgram): void {
    if (this.programs.has(program.id)) throw new Error(`程序 ${program.id} 已经登记过了`)
    this.programs.set(program.id, program)
  }

  async list(filter: TaskFilter = {}): Promise<TaskRow[]> {
    const rows = (await Promise.all([...this.programs.values()].map((program) => program.rows()))).flat()
    return parentsFirst(rows).filter((row) => (filter.spaceId === undefined || row.spaceId === filter.spaceId)
      && (filter.parentId === undefined || row.parentId === filter.parentId)
      && (filter.state === undefined || row.state === filter.state))
  }

  async describe(taskId: string): Promise<TaskDescription> {
    for (const program of this.programs.values()) {
      const found = await program.describe(taskId)
      if (found !== null) return found
    }
    throw new ContractError('TASK_NOT_FOUND', `没有这个进程:${taskId}`)
  }
}

function parentsFirst(rows: readonly TaskRow[]): TaskRow[] {
  const listed = new Set(rows.map((row) => row.id))
  const roots: TaskRow[] = []
  const children = new Map<string, TaskRow[]>()
  for (const row of rows) {
    if (row.parentId === null || !listed.has(row.parentId)) roots.push(row)
    else children.set(row.parentId, [...(children.get(row.parentId) ?? []), row])
  }
  const withChildren = (row: TaskRow): TaskRow[] => [row, ...(children.get(row.id) ?? []).flatMap(withChildren)]
  return roots.flatMap(withChildren)
}
