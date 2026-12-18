import type { BackgroundCommand } from '@onething/contract/background'
import type { TaskEnd, TaskRow } from '@onething/contract/task'
import type { TaskProgram } from '@onething/backend-next/task'
import type { BackgroundCommands } from './process-background.js'
import { commandRef } from './process-handle.js'

export function commandProgram(background: BackgroundCommands, spaceOf: (sessionId: string) => string): TaskProgram {
  const rowOf = (command: BackgroundCommand): TaskRow => ({
    id: commandRef(command.sessionId, command.number), parentId: command.sessionId, sessionId: command.sessionId, branchId: null, spaceId: spaceOf(command.sessionId), program: 'command', label: command.command,
    state: command.status === 'running' ? 'running' : 'ended', waitingOn: null, doing: null, end: command.status === 'running' ? null : endOf(command, background.wasStopped(command.sessionId, command.number)),
    startedAt: command.startedAt, endedAt: command.endedAt,
  })
  return {
    id: 'command',
    rows: async () => background.list().map(rowOf),
    describe: async (taskId) => {
      const command = background.list().find((one) => commandRef(one.sessionId, one.number) === taskId)
      return command === undefined ? null : { row: rowOf(command), settings: null, settingRows: null, open: null, memory: null }
    },
  }
}

function endOf(command: BackgroundCommand, stopped: boolean): TaskEnd {
  if (command.signal !== null) return stopped ? { outcome: 'stopped', code: null, summary: null } : { outcome: 'failed', code: null, summary: `被信号 ${command.signal} 杀掉` }
  if (stopped) return { outcome: 'stopped', code: command.exitCode, summary: null }
  return command.exitCode === 0 ? { outcome: 'completed', code: 0, summary: null } : { outcome: 'failed', code: command.exitCode, summary: `退出码 ${command.exitCode}` }
}
