import { create } from 'zustand'

interface TodoPanelState {
  switcherOpen: boolean
  reveal: { id: string; line: number; at: number } | null
  openSwitcher: () => void
  closeSwitcher: () => void
  revealItem: (id: string, line: number) => void
  consumeReveal: () => void
}

export const useTodoPanelState = create<TodoPanelState>()(set => ({
  switcherOpen: false,
  reveal: null,
  openSwitcher: () => set({ switcherOpen: true }),
  closeSwitcher: () => set({ switcherOpen: false }),
  revealItem: (id, line) => set({ reveal: { id, line, at: Date.now() } }),
  consumeReveal: () => set({ reveal: null }),
}))

export function resetTodoPanelState(): void {
  useTodoPanelState.setState({ switcherOpen: false, reveal: null })
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetTodoPanelState)
}
