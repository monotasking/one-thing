import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { DEFAULT_PANEL_VISIBILITY, PanelVisibilityContext } from './visibility'
import type { PanelVisibility } from './visibility'
import { SettingsMock } from './SettingsMock'
import { SearchPanel } from '../search/components/SearchPanel'
import { NotificationsPanel } from './NotificationsPanel'
import { WorkspaceOverview } from '../workspace/components/WorkspaceOverview'
import { WorkspaceHeader } from '../workspace/components/WorkspaceHeader'
import { AppsPanel } from './AppsPanel'
import { MusicPanel } from './MusicPanel'
import { MemoryPanel } from './memory/MemoryPanel'
import { TodoPanel } from './todo/TodoPanel'
import { TodoStripHeader } from './todo/TodoHeader'
import { TasksPanel } from '../tasks/TasksPanel'
import { ExposeView } from '../expose/components/ExposeView'
import { BoardPanel } from '../expose/components/BoardPanel'
import type { ComponentType } from 'react'
import type { StripHeaderProps } from '../workbench/kinds'
import {
  APPS_ITEM_ID,
  BOARD_ITEM_ID,
  NOTIFICATIONS_ITEM_ID,
  SESSIONS_ITEM_ID,
  SETTINGS_ITEM_ID,
  TASKS_ITEM_ID,
  WORKSPACE_ITEM_ID,
} from '../stage/items'

const RENDERERS: Record<string, () => ReactNode> = {
  [SESSIONS_ITEM_ID]: ExposeView,
  [SETTINGS_ITEM_ID]: SettingsMock,
  search: SearchPanel,
  music: MusicPanel,
  todo: TodoPanel,
  memory: MemoryPanel,
  [NOTIFICATIONS_ITEM_ID]: NotificationsPanel,
  [TASKS_ITEM_ID]: TasksPanel,
  [BOARD_ITEM_ID]: BoardPanel,
  [WORKSPACE_ITEM_ID]: WorkspaceOverview,
  [APPS_ITEM_ID]: AppsPanel,
}

export const PANEL_HEADERS: Readonly<Partial<Record<string, ComponentType<StripHeaderProps>>>> = {
  todo: TodoStripHeader,
  [WORKSPACE_ITEM_ID]: WorkspaceHeader,
}

export function renderContent(
  id: string | null,
  visibility: PanelVisibility = DEFAULT_PANEL_VISIBILITY,
): ReactNode {
  if (!id) return null
  if (!RENDERERS[id]) return null
  return <PanelInstance id={id} visible={visibility.visible} interactive={visibility.interactive} headerInStrip={visibility.headerInStrip === true} />
}

function PanelInstance({ id, visible, interactive, headerInStrip }: { id: string; visible: boolean; interactive: boolean; headerInStrip: boolean }) {
  const visibility = useMemo<PanelVisibility>(() => ({ visible, interactive, headerInStrip }), [visible, interactive, headerInStrip])
  const tree = useMemo(() => {
    const R = RENDERERS[id]
    return (
      <ErrorBoundary where={id}>
        <R />
      </ErrorBoundary>
    )
  }, [id])
  return <PanelVisibilityContext.Provider value={visibility}>{tree}</PanelVisibilityContext.Provider>
}
