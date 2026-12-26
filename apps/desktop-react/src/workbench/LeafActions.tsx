import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Columns2,
  Ellipsis,
  Folder,
  Pencil,
  PictureInPicture2,
  Pin,
  PinOff,
  Rows2,
  Unlink,
  X,
} from '../components/icons'
import { IconButton } from '../ui/IconButton'
import { Menu, MenuItem, MenuSection, MenuSeparator, Submenu } from '../ui/Menu'
import { announce } from '../ui/a11y/live-region'
import { useT } from '../i18n'
import { dropRef, pairIntoIndex, unpairTab } from './drop-commit'
import { useLeafMenuAt, useLeafMenuStore } from './leaf-menu'
import { canDetachTabAt, useCloseLeafTab } from './leaf-tabs'
import { contentFits, contentKindOf, isCompanionRef, partsOfContent, refId, renamerOf, stripAccessoryOf } from './kinds'
import { useTabRename } from './tab-rename'
import { useLiveTitle } from '../stage/live-title'
import { isPinnedAt, previewIndexOf } from './tree'
import {
  SESSION_OPEN_MODE_LABELS,
  SESSION_OPEN_MODES,
  useSessionOpenMode,
} from '../data/session-open-mode'
import {
  hiddenInRegion,
  regionOfLeafIn,
  useWorkbenchStore,
} from './store'
import { edgeRegion, SINGLE_LEAF_REGIONS } from './regions'
import type { MessageKey } from '../i18n'
import type { ShelfSide } from '../stage/types'
import type { PaneLeafNode } from './tree'
import s from './LeafActions.module.css'

export function LeafActions({ leaf, reach = true, hostRows }: { leaf: PaneLeafNode; reach?: boolean; hostRows?: (done: () => void) => ReactNode }) {
  const t = useT()
  const allHidden = useWorkbenchStore((st) => st.hidden)
  const region = useWorkbenchStore((st) => regionOfLeafIn(st.regions, leaf.id))
  const splitLeaf = useWorkbenchStore((st) => st.splitLeaf)
  const restoreHidden = useWorkbenchStore((st) => st.restoreHidden)
  const hidden = useMemo(() => hiddenInRegion(allHidden, region), [allHidden, region])
  const closeAt = useCloseLeafTab(leaf)
  const [reachAt, setReachAt] = useState<{ x: number; y: number } | null>(null)
  const menuAt = useLeafMenuAt(leaf.id)
  const closeMenu = useLeafMenuStore((st) => st.closeLeafMenu)
  const at = useMemo(() => {
    const named = menuAt?.tabId
      ? leaf.tabs.findIndex((ref) => refId(ref) === menuAt.tabId)
      : -1
    return named >= 0 ? named : leaf.active
  }, [menuAt?.tabId, leaf.tabs, leaf.active])
  const target = leaf.tabs[at] ?? null
  const menuAction = useLiveTitle(target ? refId(target) : null)?.menuAction
  const detachable = useWorkbenchStore(
    (st) => target !== null && canDetachTabAt(st.regions, leaf.id, at),
  )
  const singleLeaf = region !== null && SINGLE_LEAF_REGIONS.includes(region)
  const canSplit = leaf.tabs.length > 1
  const previewAt = previewIndexOf(leaf)
  const isPreview = previewAt !== undefined && previewAt === at
  const promoteTab = useWorkbenchStore((st) => st.promoteTab)
  const isCompanion = target !== null && isCompanionRef(target)
  const pinned = isCompanion && isPinnedAt(leaf, at)
  const setTabPinned = useWorkbenchStore((st) => st.setTabPinned)
  const openMode = useSessionOpenMode((st) => st.mode)
  const setOpenMode = useSessionOpenMode((st) => st.setMode)
  const isPair = target !== null && partsOfContent(target) !== null
  const canPairLeft = !isPair && at > 0 && partsOfContent(leaf.tabs[at - 1]) === null
  const canPairRight
    = !isPair
      && at < leaf.tabs.length - 1
      && partsOfContent(leaf.tabs[at + 1]) === null

  const activeRef = leaf.tabs[leaf.active] ?? null
  const Accessory = stripAccessoryOf(activeRef)

  return (
    <div className={s.actions} data-testid="leaf-actions" data-pane-actions={leaf.id}>
      {Accessory && activeRef && <Accessory contentRef={activeRef} />}
      {reach && hidden.length > 0 && (
        <IconButton
          icon={Ellipsis}
          size="xs"
          label={t('workbench.hiddenTabs')}
          testId={`pane-hidden:${leaf.id}`}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setReachAt({ x: rect.left, y: rect.bottom })
          }}
        />
      )}

      {reachAt && (
        <Menu x={reachAt.x} y={reachAt.y} onClose={() => setReachAt(null)} label={t('workbench.hiddenTabs')}>
          {hidden.length > 0 && (
            <>
              <MenuSection>{t('workbench.hiddenTabs')}</MenuSection>
              {hidden.map((entry) => {
                const id = refId(entry.ref)
                const kind = contentKindOf(entry.ref.kind)
                return (
                  <MenuItem
                    key={id}
                    onClick={() => {
                      restoreHidden(id)
                      setReachAt(null)
                    }}
                  >
                    <span className={s.menuLine}>
                      <span className={s.menuMain}>{kind?.title(entry.ref).text ?? entry.ref.key}</span>
                      <span className={s.menuTrail}>{t('workbench.hiddenNote')}</span>
                    </span>
                  </MenuItem>
                )
              })}
            </>
          )}
        </Menu>
      )}

      {menuAt && (
        <Menu x={menuAt.x} y={menuAt.y} onClose={closeMenu} label={t('workbench.tabActions')}>
          {menuAction && (
            <MenuItem
              disabled={menuAction.busy}
              onClick={() => {
                closeMenu()
                menuAction.run()
              }}
            >
              <span className={s.menuLine}>
                <Folder className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
                <span className={s.menuMain}>{menuAction.label}</span>
              </span>
            </MenuItem>
          )}
          {target && contentKindOf(target.kind)?.resident && renamerOf(target) && (
            <>
              <MenuItem
                onClick={() => {
                  closeMenu()
                  useTabRename.getState().start(leaf.id, refId(target))
                }}
              >
                <span className={s.menuLine}>
                  <Pencil className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
                  <span className={s.menuMain}>{t('workbench.rename')}</span>
                </span>
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          {!singleLeaf && (<>
          <MenuItem
            disabled={!canPairRight}
            onClick={() => {
              if (!canPairRight || !target) return
              pairIntoIndex(leaf.tabs[at + 1], leaf.id, at, 'right')
              closeMenu()
            }}
          >
            <span className={s.menuLine}>
              <Columns2 className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
              <span className={s.menuMain}>{t('workbench.pairRight')}</span>
            </span>
          </MenuItem>
          <MenuItem
            disabled={!canPairLeft}
            onClick={() => {
              if (!canPairLeft || !target) return
              pairIntoIndex(leaf.tabs[at - 1], leaf.id, at, 'left')
              closeMenu()
            }}
          >
            <span className={s.menuLine}>
              <Columns2 className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
              <span className={s.menuMain}>{t('workbench.pairLeft')}</span>
            </span>
          </MenuItem>
          </>)}
          {isPair && (
            <MenuItem
              onClick={() => {
                unpairTab(leaf.id, at)
                closeMenu()
              }}
            >
              <span className={s.menuLine}>
                <Unlink className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
                <span className={s.menuMain}>{t('workbench.unpair')}</span>
              </span>
            </MenuItem>
          )}
          {isPreview && (
            <MenuItem
              onClick={() => {
                promoteTab(leaf.id, at)
                closeMenu()
              }}
            >
              <span className={s.menuLine}>
                <Pin className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
                <span className={s.menuMain}>{t('workbench.tabKeep')}</span>
              </span>
            </MenuItem>
          )}

          {isCompanion && (
            <MenuItem
              onClick={() => {
                setTabPinned(leaf.id, at, !pinned)
                announce(t(pinned ? 'workbench.tabUnpinned' : 'workbench.tabPinned'))
                closeMenu()
              }}
            >
              <span className={s.menuLine}>
                {pinned
                  ? <PinOff className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
                  : <Pin className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />}
                <span className={s.menuMain}>
                  {t(pinned ? 'workbench.tabUnpin' : 'workbench.tabPin')}
                </span>
              </span>
            </MenuItem>
          )}

          <MenuSeparator />
          <MenuItem
            disabled={!detachable}
            onClick={() => {
              if (!detachable || !target) return
              dropRef(target, { kind: 'float' })
              announce(t('drag.movedToFloat'))
              closeMenu()
            }}
          >
            <span className={s.menuLine}>
              <PictureInPicture2 className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
              <span className={s.menuMain}>{t('drag.menuTearOff')}</span>
            </span>
          </MenuItem>
          <Submenu label={t('drag.menuMoveTo')} disabled={!detachable}>
            {EDGE_CHOICES.filter((choice) => target && contentFits(target, edgeRegion(choice.side))).map((choice) => (
              <MenuItem
                key={choice.side}
                onClick={() => {
                  if (!detachable || !target) return
                  dropRef(target, { kind: 'edge', side: choice.side })
                  announce(t('drag.movedToEdge', { side: t(choice.sideKey) }))
                  closeMenu()
                }}
              >
                <span className={s.menuLine}>
                  <span className={s.menuMain}>{t(choice.shelfKey)}</span>
                </span>
              </MenuItem>
            ))}
          </Submenu>

          {!singleLeaf && (
            <Submenu label={t('workbench.split')} disabled={!canSplit}>
              {SPLIT_CHOICES.map((choice) => (
                <MenuItem
                  key={choice.id}
                  onClick={() => {
                    splitLeaf(leaf.id, choice.dir, undefined, choice.before)
                    closeMenu()
                  }}
                >
                  <span className={s.menuLine}>
                    <choice.Icon className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
                    <span className={s.menuMain}>{t(choice.labelKey)}</span>
                  </span>
                </MenuItem>
              ))}
            </Submenu>
          )}

          <MenuSeparator />
          <MenuItem
            disabled={!detachable}
            onClick={() => {
              if (!detachable || !target) return
              void closeAt(at)
              closeMenu()
            }}
          >
            <span className={s.menuLine}>
              <X className={s.menuIcon} strokeWidth={1.75} aria-hidden="true" />
              <span className={s.menuMain}>{t('workbench.tabClose')}</span>
            </span>
          </MenuItem>

          <MenuSeparator />
          <Submenu label={t('sessions.openMode')}>
            {SESSION_OPEN_MODES.map((option) => (
              <MenuItem
                key={option}
                checked={option === openMode}
                onClick={() => {
                  setOpenMode(option)
                  closeMenu()
                }}
              >
                <span className={s.menuLine}>
                  <span className={s.menuMain}>{t(SESSION_OPEN_MODE_LABELS[option])}</span>
                </span>
              </MenuItem>
            ))}
          </Submenu>
          {hostRows?.(closeMenu)}

        </Menu>
      )}
    </div>
  )
}

const EDGE_CHOICES: readonly {
  side: ShelfSide
  shelfKey: MessageKey
  sideKey: MessageKey
}[] = [
  { side: 'left', shelfKey: 'shelf.labelLeft', sideKey: 'drag.sideLeft' },
  { side: 'right', shelfKey: 'shelf.labelRight', sideKey: 'drag.sideRight' },
  { side: 'bottom', shelfKey: 'shelf.labelBottom', sideKey: 'drag.sideBottom' },
]

const SPLIT_CHOICES = [
  { id: 'right', dir: 'row', before: false, Icon: Columns2, labelKey: 'workbench.splitRight' },
  { id: 'left', dir: 'row', before: true, Icon: Columns2, labelKey: 'workbench.splitLeft' },
  { id: 'down', dir: 'col', before: false, Icon: Rows2, labelKey: 'workbench.splitDown' },
  { id: 'up', dir: 'col', before: true, Icon: Rows2, labelKey: 'workbench.splitUp' },
] as const
