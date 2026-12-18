import { FILE_LINES_DEFAULT_LIMIT, fileLinesSource, type HandleSource } from '@onething/backend-next/handle'
import type { BackgroundCommands } from './process-background.js'

export const COMMAND_HANDLE_KIND = 'command'

export function commandRef(sessionId: string, number: number): string {
  return `${sessionId}#${number}`
}

export function commandHandleSource(background: BackgroundCommands): HandleSource {
  return fileLinesSource({
    kind: COMMAND_HANDLE_KIND,
    defaultLimit: FILE_LINES_DEFAULT_LIMIT,
    segmented: true,
    state: (row) => {
      const command = background.list().find((one) => commandRef(one.sessionId, one.number) === row.source.ref)
      if (command === undefined) return { key: 'gone' }
      if (command.status === 'running') return { key: 'running' }
      return { key: 'exited', values: { code: command.exitCode ?? command.signal ?? '?' } }
    },
  })
}
