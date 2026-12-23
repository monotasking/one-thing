import { resolveIcon, X } from '../icons'
import { useT } from '../../i18n'
import { Menu, MenuItem, MenuSection, MenuSeparator } from '../../ui/Menu'
import {
  closeLooseRef,
  closeStageEntry,
  currentPlacementOf,
  isEntryOpen,
  looseTabsBehind,
  moveEntryTo,
  moveLooseRefTo,
  placementOfRef,
  showTabInLeaf,
} from '../../stage/entries'
import { findItem } from '../../stage/items'
import { stageLauncherOf } from '../../stage/launchers'
import { OPEN_PLACEMENT_CHOICES, placementKey } from '../../stage/types'
import type { OpenPlacement } from '../../stage/types'
import { contentKindOf, refId } from '../../workbench/kinds'
import { useLiveTitleStore } from '../../stage/live-title'
import { closeEntryMenu, useEntryMenu, type EntryMenuState } from './entry-menu'

export function EntryMenuHost() {
  const open = useEntryMenu((st) => st.open)
  return open ? <EntryMenu open={open} /> : null
}

function EntryMenu({ open }: { open: EntryMenuState }) {
  const t = useT()
  const titles = useLiveTitleStore((st) => st.titles)
  const { target, leafId } = open
  const item = target.kind === 'item' ? findItem(target.itemId) : undefined
  const MenuRows = item ? stageLauncherOf(item.id)?.MenuRows : undefined
  const chosen = target.kind === 'item' ? currentPlacementOf(target.itemId) : placementOfRef(target.ref)
  const behind = leafId ? looseTabsBehind(leafId) : []
  const closable = target.kind === 'ref' || isEntryOpen(target.itemId)

  const pick = (placement: OpenPlacement) => {
    closeEntryMenu()
    if (target.kind === 'item') moveEntryTo(target.itemId, placement)
    else moveLooseRefTo(target.ref, placement)
  }
  const close = () => {
    closeEntryMenu()
    if (target.kind === 'item') void closeStageEntry(target.itemId)
    else void closeLooseRef(target.ref)
  }

  return (
    <Menu
      x={open.x}
      y={open.y}
      onClose={closeEntryMenu}
      label={item ? t(item.titleKey) : t('place.title')}
      minWidth="var(--entry-menu-w)"
    >
      <MenuSection>{t('place.title')}</MenuSection>
      {OPEN_PLACEMENT_CHOICES.map((choice) => (
        <MenuItem
          key={choice.key}
          testId={`place-${choice.key}`}
          icon={resolveIcon(choice.icon)}
          checked={chosen !== null && placementKey(chosen) === choice.key}
          onClick={() => pick(choice.placement)}
        >
          {t(choice.labelKey)}
        </MenuItem>
      ))}
      {MenuRows && (
        <>
          <MenuSeparator />
          <MenuRows onDone={closeEntryMenu} />
        </>
      )}
      {behind.length > 0 && leafId && (
        <>
          <MenuSeparator />
          <MenuSection>{t('place.behind')}</MenuSection>
          {behind.map((ref) => (
            <MenuItem
              key={refId(ref)}
              icon={resolveIcon(contentKindOf(ref.kind)?.icon(ref) ?? 'Square')}
              onClick={() => {
                closeEntryMenu()
                showTabInLeaf(leafId, ref)
              }}
            >
              {titles[refId(ref)]?.text ?? contentKindOf(ref.kind)?.title(ref).text ?? ref.key}
            </MenuItem>
          ))}
        </>
      )}
      {closable && (
        <>
          <MenuSeparator />
          <MenuItem icon={X} testId="place-close" onClick={close}>
            {t('common.close')}
          </MenuItem>
        </>
      )}
    </Menu>
  )
}
