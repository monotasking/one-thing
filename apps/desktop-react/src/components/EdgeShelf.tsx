import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useStageStore } from '../stage/store'
import {
  clampShelfThickness,
  shelfThicknessBudget,
  shelfViewportExtent,
  thicknessFromPointer,
} from '../stage/transitions'
import { panelIdOf } from '../stage/panel-ref'
import { occludedByFull, useWorkbenchStore } from '../workbench/store'
import { edgeRegion } from '../workbench/regions'
import { PaneTree } from '../workbench/PaneTree'
import { COLLAPSED_PANEL_VISIBILITY, DEFAULT_PANEL_VISIBILITY, PanelVisibilityContext } from '../content/visibility'
import { leafCount } from '../workbench/layout'
import { FocusScope } from '../focus/FocusScope'
import { perfMark } from '../services/perf'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import type { PaneHostChrome } from '../workbench/PaneLeaf'
import { NavigateArrows } from '../workbench/NavigateArrows'
import { MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { PointerTrack } from '../ui/drag'
import { FLASH_MS } from './motion'
import { LeftShelfToggle } from './ShelfToggle'
import { SidebarFoot } from './SidebarFoot'
import type { ShelfSide, Viewport } from '../stage/types'
import s from './EdgeShelf.module.css'

export const SHELF_LABEL_KEY: Record<ShelfSide, MessageKey> = {
  left: 'shelf.labelLeft',
  right: 'shelf.labelRight',
  bottom: 'shelf.labelBottom',
}

const SIDE_CLASS: Record<ShelfSide, string> = {
  left: s.sideLeft,
  right: s.sideRight,
  bottom: s.sideBottom,
}

function thicknessStyle(side: ShelfSide, px: string): { width?: string; height?: string } {
  return side === 'bottom' ? { height: px } : { width: px }
}

function outerEdgeOf(side: ShelfSide, rect: DOMRect): number {
  if (side === 'left') return rect.left
  if (side === 'right') return rect.right
  return rect.bottom
}

function readViewport(): Viewport {
  return { w: window.innerWidth, h: window.innerHeight }
}

interface Props {
  side: ShelfSide
}

export function EdgeShelf({ side }: Props) {
  const t = useT()
  const region = edgeRegion(side)
  const tree = useWorkbenchStore((st) => st.regions[region])
  const occluded = useWorkbenchStore((st) => occludedByFull(st, region))
  const shelf = useStageStore((st) => st.shelves[side])
  const flashPinned = useStageStore((st) => st.flashPinned)
  const flashSide = useStageStore((st) => st.flashSide)
  const setShelfThickness = useStageStore((st) => st.setShelfThickness)
  const toggleShelfCollapsed = useStageStore((st) => st.toggleShelfCollapsed)
  const shelfToFloat = useStageStore((st) => st.shelfToFloat)
  const closeShelf = useStageStore((st) => st.closeShelf)
  const asideRef = useRef<HTMLElement>(null)

  const [flashing, setFlashing] = useState(false)
  const firstFlash = useRef(true)

  const [liveThickness, setLiveThickness] = useState<number | null>(null)

  useEffect(() => {
    if (firstFlash.current) {
      firstFlash.current = false
      return
    }
    if (flashSide !== side) return
    setFlashing(true)
    const timer = setTimeout(() => setFlashing(false), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flashPinned, flashSide, side])

  const toggleCollapsed = useCallback(() => toggleShelfCollapsed(side), [toggleShelfCollapsed, side])

  const onHandleDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      const el = e.currentTarget
      const box = asideRef.current?.getBoundingClientRect()
      if (!box) return
      const outer = outerEdgeOf(side, box)
      const vp = readViewport()
      const extent = shelfViewportExtent(side, vp)
      const budget = shelfThicknessBudget(useStageStore.getState(), side, vp)
      let last = shelf.thickness

      PointerTrack.open(el, e.pointerId, {
        move: (ev) => {
          last = clampShelfThickness(
            thicknessFromPointer(side, { x: ev.clientX, y: ev.clientY }, outer),
            extent,
            budget,
          )
          setLiveThickness(last)
        },
        end: () => {
          setLiveThickness(null)
          setShelfThickness(side, last)
        },
        cancel: () => setLiveThickness(null),
      })
    },
    [side, shelf.thickness, setShelfThickness],
  )

  const name = t(SHELF_LABEL_KEY[side])
  const activeItemId = useMemo(() => {
    const leaf = tree ? firstLeafOf(tree) : null
    const ref = leaf?.tabs[leaf.active]
    return ref ? panelIdOf(ref) : null
  }, [tree])
  const ownerId = activeItemId ?? side

  const host = useMemo<PaneHostChrome>(
    () => ({
      shelf: true,
      hide: side === 'left' ? undefined : toggleCollapsed,
      titleRow:
        side === 'left'
          ? {
              lead: true,
              trailing: (
                <>
                  <NavigateArrows />
                  <LeftShelfToggle place="shelf" />
                </>
              ),
            }
          : undefined,
      menuRows: (done) => (
        <>
          <MenuSeparator />
          <MenuSection>{name}</MenuSection>
          <MenuItem testId="shelf-pop-out" onClick={() => { done(); shelfToFloat(side) }}>{t('shelf.popOut')}</MenuItem>
          <MenuItem testId="shelf-close-all" onClick={() => { done(); closeShelf(side) }}>{t('shelf.closeAll')}</MenuItem>
        </>
      ),
    }),
    [closeShelf, name, shelfToFloat, side, t, toggleCollapsed],
  )

  if (!tree) return null
  const thickness = liveThickness ?? shelf.thickness
  const multi = leafCount(tree) > 1
  return (
    <aside
      ref={asideRef}
      className={[
        s.shelf,
        SIDE_CLASS[side],
        shelf.collapsed && s.collapsed,
        liveThickness !== null && s.dragging,
        flashing && s.flashing,
      ]
        .filter(Boolean)
        .join(' ')}
      style={thicknessStyle(side, shelf.collapsed ? '0px' : `${thickness}px`)}
      aria-label={name}
      data-tip-land={side === 'left' ? 'right' : undefined}
      data-shelf={side}
      data-shelf-collapsed={shelf.collapsed || undefined}
      data-shelf-thickness={shelf.collapsed ? Math.round(shelf.thickness) : undefined}
    >
      {!shelf.collapsed && (
        <div
          className={s.handle}
          onPointerDown={onHandleDown}
          role="separator"
          aria-label={t('shelf.resize', { name })}
          aria-orientation={side === 'left' || side === 'right' ? 'vertical' : 'horizontal'}
        />
      )}
      <FocusScope scope="shelf-layer" owner={ownerId} inert={occluded || shelf.collapsed}>
        {({ scopeProps }) => (
          <div
            {...scopeProps}
            className={shelf.collapsed ? `${s.body} ${s.bodyHidden}` : s.body}
            style={thicknessStyle(side, `calc(${thickness}px - var(--bw-1))`)}
            data-shelf-body={side}
            inert={occluded || shelf.collapsed || undefined}
            data-panel={activeItemId ?? ''}
            data-pane-region={region}
            data-pane-multi={multi || undefined}
            onPointerDownCapture={() => perfMark(`shelf.activate:${side}`)}
          >
            <PanelVisibilityContext.Provider
              value={shelf.collapsed ? COLLAPSED_PANEL_VISIBILITY : DEFAULT_PANEL_VISIBILITY}
            >
              <PaneTree node={tree} host={host} />
              {side === 'left' && <SidebarFoot />}
            </PanelVisibilityContext.Provider>
          </div>
        )}
      </FocusScope>
    </aside>
  )
}

function firstLeafOf(node: import('../workbench/tree').PaneNode): import('../workbench/tree').PaneLeafNode | null {
  if (node.kind === 'leaf') return node
  return firstLeafOf(node.a) ?? firstLeafOf(node.b)
}
