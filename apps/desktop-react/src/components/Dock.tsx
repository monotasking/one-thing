import { Fragment, useRef, useState } from 'react'
import { useStageStore } from '../stage/store'
import { useBackendHas, type BackendHas } from '../platform/backend-capabilities'
import {
  GLOBAL_ITEMS,
  NOTIFICATIONS_ITEM_ID,
  SESSION_ITEMS,
  WORKSPACE_ITEM_ID,
} from '../stage/items'
import { useUnreadCount } from '../services/notify-store'
import { useTileDots } from '../stage/tile-dots'
import { WorkspaceMenuRows } from '../workspace/components/WorkspaceMenuRows'
import { useWorkspacePalette } from '../workspace/components/palette-hub'
import { currentWorkspace } from '../workspace/projection'
import { useWorkspaceViews } from '../workspace/store'
import sw from '../workspace/swatch.module.css'
import { FocusScope } from '../focus/FocusScope'
import { DockTile } from './DockTile'
import { panelRef } from '../stage/panel-ref'
import { stageLauncherOf } from '../stage/launchers'
import { openStageItem } from '../stage/open-item'
import { useContentDrag } from '../workbench/useContentDrag'
import { useDockLens } from './useDockLens'
import { Menu, MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { useT } from '../i18n'
import { isItemHidden, memoryIsAt } from '../stage/transitions'
import { DOCK_AXIS, OPEN_PLACEMENT_CHOICES } from '../stage/types'
import type { DockEdge, DockMagnifyLevel, DockSize, StageItemSpec } from '../stage/types'
import type { LabelSide } from './DockTile'
import s from './Dock.module.css'
import { Separator } from '../ui/Separator'

type Tile =
  | { kind: 'item'; item: StageItemSpec }
  | { kind: 'plus' }

function tilesFor(
  hiddenItems: readonly string[],
  has: BackendHas,
): { tiles: Tile[]; sepAfter: number } {
  const shown = (items: StageItemSpec[]) => items.filter((i) => !isItemHidden(hiddenItems, i.id) && has(i.requires, i.nextOnly))
  const session = shown(SESSION_ITEMS)
  return {
    tiles: [
      ...session.map((item) => ({ kind: 'item' as const, item })),
      ...shown(GLOBAL_ITEMS).map((item) => ({ kind: 'item' as const, item })),
      { kind: 'plus' },
    ],
    sepAfter: session.length - 1,
  }
}

const PIN_FROM = OPEN_PLACEMENT_CHOICES.findIndex((c) => c.pin)

const SIZE_CLASS: Record<DockSize, string> = {
  sm: s.sizeSm,
  md: s.sizeMd,
  lg: s.sizeLg,
}

const MAGNIFY_CLASS: Record<DockMagnifyLevel, string> = {
  sm: s.magnifySm,
  md: s.magnifyMd,
  lg: s.magnifyLg,
}

const LABEL_SIDE: Record<DockEdge, LabelSide> = {
  bottom: 'top',
  top: 'bottom',
  left: 'right',
  right: 'left',
}

const ANCHOR_START: Record<DockEdge, boolean> = {
  bottom: false,
  right: false,
  top: true,
  left: true,
}

export function Dock() {
  const t = useT()
  const placements = useStageStore((st) => st.placements)
  const memory = useStageStore((st) => st.memory)
  const dockEdge = useStageStore((st) => st.dockEdge)
  const dockSize = useStageStore((st) => st.dockSize)
  const dockMagnify = useStageStore((st) => st.dockMagnify)
  const dockMagnifyLevel = useStageStore((st) => st.dockMagnifyLevel)
  const dockRunningDot = useStageStore((st) => st.dockRunningDot)
  const dockAlign = useStageStore((st) => st.dockAlign)
  const hiddenItems = useStageStore((st) => st.hiddenItems)
  const click = useStageStore((st) => st.clickDockIcon)
  const openAs = useStageStore((st) => st.openAs)
  const setItemHidden = useStageStore((st) => st.setItemHidden)
  const unread = useUnreadCount()
  const tileDots = useTileDots((st) => st.dots)
  const workspace = currentWorkspace(useWorkspaceViews())
  const openWorkspacePalette = useWorkspacePalette((st) => st.setOpen)

  const dragTileId = useRef<string | null>(null)
  const startTileDrag = useContentDrag({
    ref: () => {
      const id = dragTileId.current
      if (!id) return null
      const launcher = stageLauncherOf(id)
      return launcher?.dragRef ? launcher.dragRef() : panelRef(id)
    },
  })

  const [menu, setMenu] = useState<{ item: StageItemSpec; title: string; x: number; y: number } | null>(
    null,
  )
  const closeMenu = () => setMenu(null)
  const MenuRows = menu ? stageLauncherOf(menu.item.id)?.MenuRows : undefined
  const menuLauncherRows = MenuRows ? <MenuRows onDone={closeMenu} /> : null

  const axis = DOCK_AXIS[dockEdge]
  const backendHas = useBackendHas()
  const { tiles, sepAfter } = tilesFor(hiddenItems, backendHas)
  const { stripRef, onMouseMove, onMouseLeave } = useDockLens({
    edge: dockEdge,
    align: dockAlign,
    enabled: dockMagnify,
  })

  return (
    <FocusScope scope="dock" rootRef={stripRef}>
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          data-dock="strip"
          data-tip-land={LABEL_SIDE[dockEdge]}
          data-nodrop=""
          className={[
            s.strip,
            SIZE_CLASS[dockSize],
            MAGNIFY_CLASS[dockMagnifyLevel],
            axis === 'y' && s.vertical,
            ANCHOR_START[dockEdge] && s.anchorStart,
          ]
            .filter(Boolean)
            .join(' ')}
          onMouseMove={onMouseMove}
          onMouseLeave={onMouseLeave}
        >
          <span className={s.bg} data-dock="plate" aria-hidden="true" />
          <span className={s.hit} data-dock="hit" aria-hidden="true" />
          {tiles.map((tile, i) => {
            const node =
              tile.kind === 'plus' ? (
                <DockTile
                  key="__plus"
                  title={t('dock.add')}
                  plus
                  labelSide={LABEL_SIDE[dockEdge]}
                />
              ) : (
                <DockTile
                  key={tile.item.id}
                  title={t(tile.item.titleKey)}
                  testId={`dock-tile-${tile.item.id}`}
                  icon={tile.item.icon}
                  badge={tile.item.badge}
                  dot={(tile.item.id === NOTIFICATIONS_ITEM_ID && unread > 0) || tileDots[tile.item.id] === true}
                  face={
                    tile.item.id === WORKSPACE_ITEM_ID && workspace
                      ? { className: sw[workspace.swatch] }
                      : undefined
                  }
                  running={dockRunningDot && tile.item.id in placements}
                  labelSide={LABEL_SIDE[dockEdge]}
                  onClick={() => openStageItem(tile.item.id)}
                  onDragPointerDown={(e) => {
                    dragTileId.current = tile.item.id
                    startTileDrag(e)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({
                      item: tile.item,
                      title: t(tile.item.titleKey),
                      x: e.clientX,
                      y: e.clientY,
                    })
                  }}
                />
              )
            if (i === sepAfter) {
              return (
                <Fragment key={`group-${i}`}>
                  {node}
                  <Separator orientation={axis === 'y' ? 'horizontal' : 'vertical'} className={s.sep} />
                </Fragment>
              )
            }
            return node
          })}

          {menu && (
            <Menu x={menu.x} y={menu.y} onClose={closeMenu} label={menu.title}>
              {menu.item.id === WORKSPACE_ITEM_ID ? (
                <WorkspaceMenuRows
                  onOpenOverview={() => click(WORKSPACE_ITEM_ID)}
                  onCreate={() => openWorkspacePalette(true)}
                  onDone={closeMenu}
                />
              ) : menuLauncherRows ? (
                menuLauncherRows
              ) : (
                <>
                  <MenuSection>{t('dock.openWith')}</MenuSection>
                  {OPEN_PLACEMENT_CHOICES.map((c, i) => (
                    <Fragment key={c.key}>
                      {i === PIN_FROM && <MenuSection>{t('stage.pinToEdge')}</MenuSection>}
                      <MenuItem
                        checked={memoryIsAt(memory[menu.item.id], c.placement)}
                        onClick={() => {
                          openAs(menu.item.id, c.placement)
                          closeMenu()
                        }}
                      >
                        {t(c.labelKey)}
                      </MenuItem>
                    </Fragment>
                  ))}
                </>
              )}
              <MenuSeparator />

              <MenuItem
                disabled={menu.item.alwaysInDock === true}
                onClick={() => {
                  setItemHidden(menu.item.id, true)
                  closeMenu()
                }}
              >
                {t('dock.hideTile')}
              </MenuItem>

              <MenuItem
                onClick={() => {
                  click('settings')
                  closeMenu()
                }}
              >
                {t('dock.settings')}
              </MenuItem>
            </Menu>
          )}
        </div>
      )}
    </FocusScope>
  )
}
