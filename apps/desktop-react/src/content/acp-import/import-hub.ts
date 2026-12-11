import { create } from 'zustand'
import type { ACPAgentState } from '@shared/ipc/acp'
import { t } from '../../i18n'
import { requestDirectory } from '../files/open-dir-hub'


export type AcpImportStep = { kind: 'agents' } | { kind: 'sessions'; agentId: string; cwd: string }

interface AcpImportState {
  open: boolean
  step: AcpImportStep
  showAgents: () => void
  showSessions: (agentId: string, cwd: string) => void
  close: () => void
}

export const useAcpImport = create<AcpImportState>()((set) => ({
  open: false,
  step: { kind: 'agents' },
  showAgents: () => set({ open: true, step: { kind: 'agents' } }),
  showSessions: (agentId, cwd) => set({ open: true, step: { kind: 'sessions', agentId, cwd } }),
  close: () => set({ open: false, step: { kind: 'agents' } }),
}))

export function agentNameOf(state: ACPAgentState): string {
  return state.config.name || state.manifest?.name || state.config.id
}

export function pickDirectoryFor(agent: ACPAgentState): void {
  useAcpImport.getState().close()
  void requestDirectory((cwd) => useAcpImport.getState().showSessions(agent.config.id, cwd), {
    title: t('acpImport.dirTitle', { name: agentNameOf(agent) }),
  })
}

export function startAcpImport(candidates: readonly ACPAgentState[]): void {
  if (candidates.length === 1) {
    pickDirectoryFor(candidates[0]!)
    return
  }
  useAcpImport.getState().showAgents()
}
