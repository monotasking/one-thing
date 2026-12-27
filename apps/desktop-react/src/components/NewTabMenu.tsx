import { useCallback, useRef } from 'react'
import { useT } from '../i18n'
import { SESSION_KIND } from '../content/session-ref'
import { itemIdOfRef, openStageItemAt } from '../stage/entries'
import { STAGE_ITEMS } from '../stage/items'
import { stageLauncherOf } from '../stage/launchers'
import { sideOfRegion } from '../stage/placement'
import { useBackendHas } from '../platform/backend-capabilities'
import { Menu, MenuItem, MenuSeparator, Submenu } from '../ui/Menu'
import { spawnContent } from '../workbench/kinds'
import { closeNewTabMenu, openNewTabMenu, useNewTabMenu } from '../workbench/new-tab'
import { CENTER_REGION } from '../workbench/regions'
import type { RegionId } from '../workbench/regions'
import type { ShelfSide } from '../stage/types'
import { regionOfLeafIn, useWorkbenchStore } from '../workbench/store'
import { allTabsIn } from '../workbench/tree'
import { DotIconButton } from './entries/EntryButton'
import { useEntries, useEntriesDot } from './entries/use-entry'
import { MessagesSquare, Plus, resolveIcon } from './icons'

async function newSessionIn(leafId: string, at: number): Promise<void> {
  const made = await spawnContent({ kind: SESSION_KIND, key: '' })
  if (made) useWorkbenchStore.getState().moveRefIntoLeaf(made, leafId, { at, activate: true })
}

export function NewTabMenu({ leafId, count }: { leafId: string; count: number }) {
  const t = useT()
  const dot = useEntriesDot('new')
  const open = useNewTabMenu((st) => st.leafId === leafId)
  const region = useWorkbenchStore((st) => regionOfLeafIn(st.regions, leafId))
  const slotRef = useRef<HTMLSpanElement>(null)
  const anchor = useCallback(() => slotRef.current?.getBoundingClientRect() ?? null, [])
  return (
    <span ref={slotRef} data-nodrop="">
      <DotIconButton
        dot={region === CENTER_REGION && dot}
        icon={Plus}
        size={region === CENTER_REGION ? 'sm' : 'xs'}
        label={t('topbar.newTab')}
        testId="new-tab"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => openNewTabMenu(leafId)}
      />
      {open && (
        <Menu x={0} y={0} anchor={anchor} owner={slotRef} label={t('topbar.newTab')} minWidth="var(--entry-menu-w)" onClose={closeNewTabMenu}>
          <NewTabRows leafId={leafId} count={count} region={region} />
        </Menu>
      )}
    </span>
  )
}

function NewTabRows({ leafId, count, region }: { leafId: string; count: number; region: RegionId | null }) {
  const t = useT()
  const items = useEntries('new')
  const side = region === null ? null : sideOfRegion(region)
  return (
    <>
      <MenuItem
        icon={MessagesSquare}
        testId="new-session"
        onClick={() => {
          closeNewTabMenu()
          void newSessionIn(leafId, count)
        }}
      >
        {t('topbar.newSession')}
      </MenuItem>
      {items.map((item) => (
        <MenuItem
          key={item.id}
          icon={resolveIcon(item.icon)}
          testId={`new-${item.id}`}
          onClick={() => {
            closeNewTabMenu()
            void stageLauncherOf(item.id)?.create?.(side ? leafId : undefined)
          }}
        >
          {t(item.titleKey)}
        </MenuItem>
      ))}
      {side && region && <ToolRows side={side} region={region} />}
      <MenuSeparator />
      {items.map((item) => {
        const Rows = stageLauncherOf(item.id)?.MenuRows
        return Rows ? (
          <Submenu key={item.id} label={t('topbar.manageKind', { name: t(item.titleKey) })}>
            <Rows onDone={closeNewTabMenu} leafId={side ? leafId : undefined} />
          </Submenu>
        ) : null
      })}
    </>
  )
}

function ToolRows({ side, region }: { side: ShelfSide; region: RegionId }) {
  const t = useT()
  const has = useBackendHas()
  const tree = useWorkbenchStore((st) => st.regions[region])
  const here = new Set(tree ? allTabsIn({ here: tree }).map(itemIdOfRef) : [])
  const tools = STAGE_ITEMS.filter(
    (item) => item.panel === 'tool' && item.entry !== 'apps' && !here.has(item.id) && has(item.requires, item.nextOnly),
  )
  if (tools.length === 0) return null
  return (
    <>
      <MenuSeparator />
      {tools.map((item) => (
        <MenuItem
          key={item.id}
          icon={resolveIcon(item.icon)}
          testId={`add-${item.id}`}
          onClick={() => {
            closeNewTabMenu()
            openStageItemAt(item.id, { kind: 'edge', side })
          }}
        >
          {t(item.titleKey)}
        </MenuItem>
      ))}
    </>
  )
}
