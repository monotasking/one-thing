import { createContext, useContext } from 'react'

export interface PanelVisibility {
  visible: boolean
  interactive: boolean
  headerInStrip?: boolean
}

export const DEFAULT_PANEL_VISIBILITY: PanelVisibility = { visible: true, interactive: true }

export const COLLAPSED_PANEL_VISIBILITY: PanelVisibility = { visible: false, interactive: false }

export const PanelVisibilityContext = createContext<PanelVisibility>(DEFAULT_PANEL_VISIBILITY)

export function usePanelVisibility(): PanelVisibility {
  return useContext(PanelVisibilityContext)
}
