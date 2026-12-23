import { sessionSidebar } from '../data/sessions-sidebar'
import { focusTree } from '../focus/registry'
import { runAfterCommit } from '../focus/after-commit'
import { holdsFocus } from '../focus/hand-over'
import { useExposeStore } from '../expose/store'
import { useSessionSidebarUi } from '../expose/sidebar-store'
import { useStageStore } from '../stage/store'
import { newSessionStarter } from '../expose/new-session-hub'

function openSidebar(): void {
  if (useStageStore.getState().sidebar.collapsed) useStageStore.getState().setSidebarCollapsed(false)
}

const sidebarHasFocus = (): boolean => holdsFocus(document.querySelector('[data-testid="app-sidebar"]'))

const focusSidebar = (): void => runAfterCommit(() => focusTree.activateScope('expose', { reason: 'open' }))

export function summonSidebar(): void {
  const { collapsed } = useStageStore.getState().sidebar
  if (!collapsed && sidebarHasFocus()) {
    useStageStore.getState().setSidebarCollapsed(true)
    runAfterCommit(() => focusTree.activateScope('composer', { reason: 'restore' }))
    return
  }
  openSidebar()
  focusSidebar()
}

export function startSessionSearch(): void {
  openSidebar()
  if (sessionSidebar()) useSessionSidebarUi.getState().openSearch()
  else useExposeStore.getState().openSearch()
  focusSidebar()
}

export function startNewSession(): void {
  const start = newSessionStarter()
  if (!start) void useExposeStore.getState().newSessionInCurrentProject()
  else if (start() === 'needs-dir') openSidebar()
}
