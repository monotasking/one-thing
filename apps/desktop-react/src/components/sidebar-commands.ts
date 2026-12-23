import { focusTree } from '../focus/registry'
import { runAfterCommit } from '../focus/after-commit'
import { holdsFocus } from '../focus/hand-over'
import { useStageStore } from '../stage/store'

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
