import { create } from 'zustand'

interface AgentMenuState {
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
}

export const useAgentMenu = create<AgentMenuState>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
}))
