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
import { DEFAULT_PANEL_VISIBILITY, PanelVisibilityContext } from '../content/visibility'
import { leafCount } from '../workbench/layout'
import { FocusScope } from '../focus/FocusScope'
import { perfMark } from '../services/perf'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { NavigateArrows } from '../workbench/NavigateArrows'
import type { PaneHostChrome } from '../workbench/PaneLeaf'
import { ButtonBase } from '../ui/ButtonBase'
import { PointerTrack } from '../ui/drag'
import { Menu, MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { IconButton } from '../ui/IconButton'
import { ChevronsLeft, ChevronsRight, ChevronsUp, X } from './icons'
import type { LucideIcon } from './icons'
import { FLASH_MS } from './motion'
import { ShelfToggleButton } from './ShelfToggle'
import type { ShelfSide, Viewport } from '../stage/types'
import s from './EdgeShelf.module.css'

const LABEL_KEY: Record<ShelfSide, MessageKey> = {
  left: 'shelf.labelLeft',
  right: 'shelf.labelRight',
  bottom: 'shelf.labelBottom',
}

const SIDE_CLASS: Record<ShelfSide, string> = {
  left: s.sideLeft,
  right: s.sideRight,
  bottom: s.sideBottom,
}

const EXPAND_ICON: Record<ShelfSide, LucideIcon> = {
  left: ChevronsRight,
  right: ChevronsLeft,
  bottom: ChevronsUp,
}

function thicknessStyle(side: ShelfSide, px: string): { width?: string; height?: string } {
  return side === 'left' || side === 'right' ? { width: px } : { height: px }
}

function outerEdgeOf(side: ShelfSide, rect: DOMRect): number {
  if (side === 'left') return rect.left
  if (side === 'right') return rect.right
  return rect.bottom
}

function readViewport(): Viewport {
  return { w: window.innerWidth, h: window.innerHeight }
}

const COLLAPSED_VISIBILITY = { visible: false, interactive: false } as const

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
  const closeShelf = useStageStore((st) => st.closeShelf)
  const shelfRail = useStageStore((st) => st.shelfRail)
  const shelfTabFace = useStageStore((st) => st.shelfTabFace)
  const paneTabFace = useStageStore((st) => st.paneTabFace)
  const setShelfRail = useStageStore((st) => st.setShelfRail)
  const shelfToFloat = useStageStore((st) => st.shelfToFloat)

  const asideRef = useRef<HTMLElement>(null)

  const [flashing, setFlashing] = useState(false)
  const firstFlash = useRef(true)

  const [liveThickness, setLiveThickness] = useState<number | null>(null)

  const [railMenuAt, setRailMenuAt] = useState<{ x: number; y: number } | null>(null)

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


  const name = t(LABEL_KEY[side])
  const activeItemId = useMemo(() => {
    const leaf = tree ? firstLeafOf(tree) : null
    const ref = leaf?.tabs[leaf.active]
    return ref ? panelIdOf(ref) : null
  }, [tree])
  const ownerId = activeItemId ?? side

  const host = useMemo<PaneHostChrome>(
    () => ({
      tabFace: side === 'left' ? shelfTabFace : paneTabFace,
      actions: (
        <>
          {side === 'left' ? <NavigateArrows /> : null}
          <ShelfHeaderActions side={side} name={name} />
        </>
      ),
      menuRows: (
        <>
          <MenuSeparator />
          <MenuSection>{name}</MenuSection>
          <MenuItem onClick={() => shelfToFloat(side)}>{t('shelf.popOut', { name })}</MenuItem>
          <MenuItem onClick={() => closeShelf(side)}>{t('shelf.closeAll', { name })}</MenuItem>
          <MenuItem
            checked={shelfRail === 'shown'}
            onClick={() => setShelfRail(shelfRail === 'shown' ? 'hidden' : 'shown')}
          >
            {t('shelf.railToggle')}
          </MenuItem>
        </>
      ),
    }),
    [shelfToFloat, t, name, side, closeShelf, shelfRail, setShelfRail, shelfTabFace, paneTabFace],
  )

  if (!tree) return null
  const thickness = liveThickness ?? shelf.thickness
  const multi = leafCount(tree) > 1
  const railShown = shelfRail === 'shown'
  const flush = shelf.collapsed && !railShown

  return (
    <aside
      ref={asideRef}
      data-tip-land={side === 'left' ? 'right' : undefined}
      className={[
        s.shelf,
        SIDE_CLASS[side],
        shelf.collapsed && s.collapsed,
        flush && s.railHidden,
        liveThickness !== null && s.dragging,
        flashing && s.flashing,
      ]
        .filter(Boolean)
        .join(' ')}
      style={thicknessStyle(
        side,
        shelf.collapsed ? (railShown ? 'var(--shelf-rail)' : '0px') : `${thickness}px`,
      )}
      aria-label={name}
      data-shelf={side}
      data-shelf-collapsed={shelf.collapsed || undefined}
      data-shelf-thickness={shelf.collapsed ? Math.round(shelf.thickness) : undefined}
    >
      {railShown && (
        <ButtonBase
          className={s.rail}
          inert={!shelf.collapsed || undefined}
          onClick={toggleCollapsed}
          onContextMenu={(e) => {
            e.preventDefault()
            setRailMenuAt({ x: e.clientX, y: e.clientY })
          }}
          aria-label={t('shelf.expand', { name })}
        >
          {(() => {
            const ExpandIcon = EXPAND_ICON[side]
            return <ExpandIcon className={s.railIcon} strokeWidth={1.75} aria-hidden="true" />
          })()}
        </ButtonBase>
      )}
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
            data-shelf-body={side}
            inert={occluded || shelf.collapsed || undefined}
            data-panel={activeItemId ?? ''}
            data-pane-region={region}
            data-pane-multi={multi || undefined}
            onPointerDownCapture={() => perfMark(`shelf.activate:${side}`)}
          >
            <PanelVisibilityContext.Provider
              value={shelf.collapsed ? COLLAPSED_VISIBILITY : DEFAULT_PANEL_VISIBILITY}
            >
              <PaneTree node={tree} host={host} />
            </PanelVisibilityContext.Provider>
          </div>
        )}
      </FocusScope>
      {shelf.collapsed && railShown && railMenuAt && (
        <Menu
          x={railMenuAt.x}
          y={railMenuAt.y}
          onClose={() => setRailMenuAt(null)}
          label={t('shelf.railMenu', { name })}
        >
          <MenuItem
            onClick={() => {
              setRailMenuAt(null)
              toggleCollapsed()
            }}
          >
            {t('shelf.expand', { name })}
          </MenuItem>
          <MenuItem
            onClick={() => {
              setRailMenuAt(null)
              setShelfRail('hidden')
            }}
          >
            {t('shelf.railHideAll')}
          </MenuItem>
        </Menu>
      )}
    </aside>
  )
}

function ShelfHeaderActions({ side, name }: { side: ShelfSide; name: string }) {
  const collapsed = useStageStore((st) => st.shelves[side].collapsed)
  if (collapsed) return null
  if (side === 'left') {
    return <ShelfToggleButton side="left" flight />
  }
  return <CloseShelfButton side={side} name={name} />
}

function CloseShelfButton({ side, name }: { side: ShelfSide; name: string }) {
  const t = useT()
  const closeShelf = useStageStore((st) => st.closeShelf)
  return (
    <IconButton
      icon={X}
      size="xs"
      label={t('shelf.close', { name })}
      onClick={() => closeShelf(side)}
    />
  )
}

function firstLeafOf(node: import('../workbench/tree').PaneNode): import('../workbench/tree').PaneLeafNode | null {
  if (node.kind === 'leaf') return node
  return firstLeafOf(node.a) ?? firstLeafOf(node.b)
}
