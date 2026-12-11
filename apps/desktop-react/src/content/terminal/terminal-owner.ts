import type { TerminalInfo } from '@shared/ipc/terminal'
import type { ACPAgentState } from '@shared/ipc/acp'

export function splitTerminalsByOwner(rows: readonly TerminalInfo[]): {
  mine: TerminalInfo[]
  agents: TerminalInfo[]
} {
  const mine: TerminalInfo[] = []
  const agents: TerminalInfo[] = []
  for (const row of rows) (row.owner?.kind === 'acp' ? agents : mine).push(row)
  return { mine, agents }
}

export function agentNameOf(agentId: string | undefined, roster: readonly ACPAgentState[] | undefined): string {
  if (!agentId) return ''
  const state = roster?.find((row) => row.config.id === agentId)
  return state?.config.name || state?.manifest?.name || agentId
}
