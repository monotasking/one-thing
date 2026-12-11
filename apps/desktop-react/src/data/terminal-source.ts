import type { TerminalInfo } from '@shared/ipc/terminal'
import { createQuery } from './kernel'
import { terminalPort } from './terminal-port'


export const terminalListQuery = createQuery<readonly TerminalInfo[]>(
  'terminal.list',
  async () => {
    const port = await terminalPort()
    await port.ready()
    const answer = await port.list()
    if (!answer.success) throw new Error(answer.error || 'terminal.list 未成功')
    return answer.terminals ?? []
  },
)

export function invalidateTerminalList(): void {
  terminalListQuery.invalidate()
}

export function resetTerminalSource(): void {
  terminalListQuery.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetTerminalSource)
}
