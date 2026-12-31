import { Fragment, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ChevronDown,
  Columns2,
  Folder,
  Pencil,
  PictureInPicture2,
  Pin,
  PinOff,
  Rows2,
  Unlink,
  X,
  resolveIcon,
} from '../components/icons'
import { IconButton } from '../ui/IconButton'
import { Input } from '../ui/Input'
import { Menu, MenuItem, MenuSection, MenuSeparator, Submenu } from '../ui/Menu'
import { announce } from '../ui/a11y/live-region'
import { useT } from '../i18n'
import { dropRef, pairIntoIndex, unpairTab } from './drop-commit'
import { useLeafMenuAt, useLeafMenuStore } from './leaf-menu'
import { canDetachTabAt, useCloseLeafTab } from './leaf-tabs'
import { contentFits, contentKindOf, isCompanionRef, partsOfContent, refId, renamerOf, stripAccessoryOf } from './kinds'
import { useTabRename } from './tab-rename'
import { useLiveTitle, useLiveTitleStore } from '../stage/live-title'
import { tabSpecOf } from './LeafStrip'
import { showTabAt } from './navigate-history'
import { isPinnedAt, leavesOf, previewIndexOf, regionsInReadOrder } from './tree'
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
import { CENTER_REGION, edgeRegion, SINGLE_LEAF_REGIONS } from './regions'
import type { RegionId } from './regions'
import type { MessageKey } from '../i18n'
import type { ShelfSide } from '../stage/types'
import type { PaneLeafNode, PaneNode } from './tree'
import type { ContentRef } from './kinds'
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
      {/*
       * 中间、右架子、下架子的标签条常驻这颗(12-31 用户「右架子和下架子也要」);左架子只画图标、
       * 放不下,浮窗不给 `reach` —— 它们只在有收起来的格时才画。
       */}
      {reach && (ALL_TABS_REGIONS.includes(region ?? '') || hidden.length > 0) && (
        <IconButton
          icon={ChevronDown}
          size="xs"
          label={t('workbench.allTabs')}
          testId={`pane-all-tabs:${leaf.id}`}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setReachAt({ x: rect.left, y: rect.bottom })
          }}
        />
      )}

      {reachAt && (
        <AllTabsMenu
          leafId={leaf.id}
          at={reachAt}
          hidden={hidden}
          onRestoreHidden={restoreHidden}
          onClose={() => setReachAt(null)}
        />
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

/** 「全部标签」钮常驻的几条标签条。 */
const ALL_TABS_REGIONS: readonly string[] = [CENTER_REGION, edgeRegion('right'), edgeRegion('bottom')]

/** 「全部标签」里的一行:一格开着的内容此刻坐在哪。 */
interface AllTabsRow {
  readonly ref: ContentRef
  readonly region: RegionId
  readonly leafId: string
  readonly index: number
}

/**
 * **全部标签**(12-31 标签整理第一期,正本「onething 标签整理方案」的「上限与收纳」):
 * 屏幕上每一格开着的内容在这里都有一行,按位置分组 —— 这一栏、别的位置(中间 / 三个架子 /
 * 浮窗)、收起来的。点一行就切过去。它并掉了从前的「⋯」(只列收起来的)与「＋」里那段
 * 「打开的标签」(只列网页、而且列的是主进程那份名单)。
 *
 * 这只组件一个种类名都不认识:名字与附注走 `tabSpecOf`(种类自述),图标走 `ContentKind.icon`。
 * 面板定宽(`--all-tabs-menu-w`),名字放不下就截断,不再被一行长网址撑开。
 */
function AllTabsMenu({
  leafId,
  at,
  hidden,
  onRestoreHidden,
  onClose,
}: {
  leafId: string
  at: { x: number; y: number }
  hidden: readonly { ref: ContentRef }[]
  onRestoreHidden: (id: string) => void
  onClose: () => void
}) {
  const t = useT()
  const regions = useWorkbenchStore((st) => st.regions)
  const titles = useLiveTitleStore((st) => st.titles)
  const [query, setQuery] = useState('')
  const all = useMemo(() => rowsOf(regions, leafId), [regions, leafId])
  /*
   * 搜索(第二期 ②):按名字与附注筛,不分大小写。筛的是这一刻的名字(活标题优先),
   * 所以网页按标题、文件按文件名都搜得到。
   */
  const words = query.trim().toLowerCase()
  const matches = (ref: ContentRef): boolean => {
    if (!words) return true
    const spec = tabSpecOf(ref, titles)
    return `${spec.label} ${spec.note ?? ''}`.toLowerCase().includes(words)
  }
  const here = all.here.filter((entry) => matches(entry.ref))
  const elsewhere = all.elsewhere.filter((entry) => matches(entry.ref))
  const hiddenShown = hidden.filter((entry) => matches(entry.ref))
  const placeLabel = (region: RegionId): string => {
    if (region === CENTER_REGION) return t('place.center')
    if (region === edgeRegion('left')) return t('place.left')
    if (region === edgeRegion('right')) return t('place.right')
    if (region === edgeRegion('bottom')) return t('place.bottom')
    return t('place.float')
  }
  const row = (entry: AllTabsRow) => {
    const id = refId(entry.ref)
    const spec = tabSpecOf(entry.ref, titles)
    const icon = contentKindOf(entry.ref.kind)?.icon(entry.ref)
    return (
      <MenuItem
        key={`${entry.leafId}:${id}`}
        icon={icon ? resolveIcon(icon) : undefined}
        onClick={() => {
          onClose()
          showTabAt(entry)
        }}
      >
        <span className={s.menuLine}>
          <span className={s.menuMain}>{spec.label}</span>
          {spec.note && <span className={s.menuTrail}>{spec.note}</span>}
        </span>
      </MenuItem>
    )
  }
  const groups: { region: RegionId; rows: AllTabsRow[] }[] = []
  for (const entry of elsewhere) {
    const last = groups.at(-1)
    if (last && last.region === entry.region) last.rows.push(entry)
    else groups.push({ region: entry.region, rows: [entry] })
  }
  return (
    <Menu
      x={at.x}
      y={at.y}
      onClose={onClose}
      label={t('workbench.allTabs')}
      className={s.allTabs}
      header={
        <Input
          size="sm"
          className={s.allTabsFind}
          value={query}
          onValueChange={setQuery}
          placeholder={t('workbench.allTabsFind')}
          aria-label={t('workbench.allTabsFind')}
        />
      }
      onEscape={() => {
        if (!query) return false
        setQuery('')
        return true
      }}
    >
      {here.length + elsewhere.length + hiddenShown.length === 0 && (
        <MenuItem disabled onClick={() => {}}>
          {t('workbench.allTabsNone')}
        </MenuItem>
      )}
      {here.length > 0 && (
        <>
          <MenuSection>{t('workbench.allTabsHere')}</MenuSection>
          {here.map(row)}
        </>
      )}
      {groups.map((group) => (
        <Fragment key={group.region}>
          <MenuSeparator />
          <MenuSection>{placeLabel(group.region)}</MenuSection>
          {group.rows.map(row)}
        </Fragment>
      ))}
      {hiddenShown.length > 0 && (
        <>
          <MenuSeparator />
          <MenuSection>{t('workbench.hiddenTabs')}</MenuSection>
          {hiddenShown.map((entry) => {
            const id = refId(entry.ref)
            const kind = contentKindOf(entry.ref.kind)
            const icon = kind?.icon(entry.ref)
            return (
              <MenuItem
                key={id}
                icon={icon ? resolveIcon(icon) : undefined}
                onClick={() => {
                  onRestoreHidden(id)
                  onClose()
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
  )
}

/** 按阅读序把每一片叶上的每一格摊开:这一片叶的归 `here`,其余按区域排在 `elsewhere`。 */
function rowsOf(
  regions: Readonly<Record<string, PaneNode>>,
  leafId: string,
): { here: AllTabsRow[]; elsewhere: AllTabsRow[] } {
  const here: AllTabsRow[] = []
  const elsewhere: AllTabsRow[] = []
  for (const region of regionsInReadOrder(regions)) {
    const tree = regions[region]
    if (!tree) continue
    for (const leaf of leavesOf(tree)) {
      leaf.tabs.forEach((ref, index) => {
        const entry: AllTabsRow = { ref, region: region as RegionId, leafId: leaf.id, index }
        if (leaf.id === leafId) here.push(entry)
        else elsewhere.push(entry)
      })
    }
  }
  return { here, elsewhere }
}
