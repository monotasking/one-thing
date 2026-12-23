import { useCallback, useRef, useState } from 'react'
import { useT } from '../i18n'
import { pressStageItem } from '../stage/entries'
import { APPS_ITEM_ID, WORKSPACE_ITEM_ID } from '../stage/items'
import { ButtonBase } from '../ui/ButtonBase'
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu'
import { WorkspaceMenuRows } from '../workspace/components/WorkspaceMenuRows'
import { useWorkspacePalette } from '../workspace/components/palette-hub'
import { currentWorkspace } from '../workspace/projection'
import { useWorkspaceViews } from '../workspace/store'
import sw from '../workspace/swatch.module.css'
import { ChevronsUpDown, Layers, LayoutGrid } from './icons'
import s from './WorkspaceSwitcher.module.css'

export function WorkspaceSwitcher() {
  const t = useT()
  const workspace = currentWorkspace(useWorkspaceViews())
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const anchor = useCallback(() => buttonRef.current?.getBoundingClientRect() ?? null, [])
  const name = workspace?.name ?? t('item.workspace')
  return (
    <>
      <ButtonBase
        ref={buttonRef}
        className={s.row}
        data-testid="entry-workspace"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('workspace.switcher', { name })}
        onClick={() => setOpen(true)}
      >
        <span className={`${s.swatch} ${workspace ? sw[workspace.swatch] : ''}`} aria-hidden="true">
          <Layers className={s.glyph} strokeWidth={1.75} />
        </span>
        <span className={s.name}>{name}</span>
        <ChevronsUpDown className={s.chev} strokeWidth={1.75} aria-hidden="true" />
      </ButtonBase>
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={anchor}
          anchorPlace="below-start"
          label={t('item.workspace')}
          minWidth="var(--entry-menu-w)"
          onClose={() => setOpen(false)}
        >
          <WorkspaceMenuRows
            onOpenOverview={() => pressStageItem(WORKSPACE_ITEM_ID)}
            onCreate={() => useWorkspacePalette.getState().setOpen(true)}
            onDone={() => setOpen(false)}
          />
          <MenuSeparator />
          <MenuItem
            icon={LayoutGrid}
            testId="entry-apps"
            onClick={() => {
              setOpen(false)
              pressStageItem(APPS_ITEM_ID)
            }}
          >
            {t('item.apps')}
          </MenuItem>
        </Menu>
      )}
    </>
  )
}
