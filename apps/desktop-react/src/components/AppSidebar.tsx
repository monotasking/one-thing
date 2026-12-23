import { useCallback, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { COLLAPSED_PANEL_VISIBILITY, DEFAULT_PANEL_VISIBILITY, PanelVisibilityContext } from '../content/visibility'
import { ExposeView } from '../expose/components/ExposeView'
import { useT } from '../i18n'
import { useStageStore } from '../stage/store'
import { clampSidebarWidth } from '../stage/transitions'
import { PointerTrack } from '../ui/drag'
import { NavigateArrows } from '../workbench/NavigateArrows'
import { SidebarFoot } from './SidebarFoot'
import { SidebarToggleButton } from './SidebarToggle'
import s from './AppSidebar.module.css'

export function AppSidebar() {
  const t = useT()
  const { width, collapsed } = useStageStore((st) => st.sidebar)
  const setSidebarWidth = useStageStore((st) => st.setSidebarWidth)
  const rootRef = useRef<HTMLElement>(null)
  const [live, setLive] = useState<number | null>(null)
  const shown = live ?? width

  const onHandleDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      const left = rootRef.current?.getBoundingClientRect().left ?? 0
      let last: number | null = null
      PointerTrack.open(e.currentTarget, e.pointerId, {
        move: (ev) => {
          const viewport = { w: window.innerWidth, h: window.innerHeight }
          last = clampSidebarWidth(ev.clientX - left, viewport, useStageStore.getState().shelves)
          setLive(last)
        },
        end: () => {
          setLive(null)
          if (last !== null) setSidebarWidth(last)
        },
        cancel: () => setLive(null),
      })
    },
    [setSidebarWidth],
  )

  return (
    <aside
      ref={rootRef}
      className={s.sidebar}
      style={{ width: collapsed ? 0 : `${shown}px` }}
      aria-label={t('sidebar.label')}
      data-testid="app-sidebar"
      data-collapsed={collapsed || undefined}
      data-resizing={live !== null || undefined}
      data-tip-land="right"
      inert={collapsed || undefined}
    >
      <div className={s.inner} style={{ width: `${shown}px` }}>
        <div className={s.head} data-testid="sidebar-head">
          <span className={s.space} />
          <NavigateArrows />
          <SidebarToggleButton place="sidebar" />
        </div>
        <PanelVisibilityContext.Provider value={collapsed ? COLLAPSED_PANEL_VISIBILITY : DEFAULT_PANEL_VISIBILITY}>
          <div className={s.sessions}>
            <ExposeView />
          </div>
        </PanelVisibilityContext.Provider>
        <SidebarFoot />
      </div>
      <div
        className={s.handle}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('sidebar.resize')}
        onPointerDown={onHandleDown}
      />
    </aside>
  )
}
