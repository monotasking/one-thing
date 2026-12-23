import { useCallback, useRef, useState } from 'react'
import { useT } from '../i18n'
import { pressStageItem } from '../stage/entries'
import { WORKSPACE_ITEM_ID } from '../stage/items'
import { ButtonBase } from '../ui/ButtonBase'
import { Menu } from '../ui/Menu'
import { Tooltip } from '../ui/Tooltip'
import { WorkspaceMenuRows } from '../workspace/components/WorkspaceMenuRows'
import { useWorkspacePalette } from '../workspace/components/palette-hub'
import { currentWorkspace } from '../workspace/projection'
import { useWorkspaceViews } from '../workspace/store'
import sw from '../workspace/swatch.module.css'
import { ChevronsUpDown, Layers } from './icons'
import s from './WorkspaceSwitcher.module.css'

export function WorkspaceSwitcher({ form }: { form: 'row' | 'icon' }) {
  const t = useT()
  const workspace = currentWorkspace(useWorkspaceViews())
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const anchor = useCallback(() => buttonRef.current?.getBoundingClientRect() ?? null, [])
  const name = workspace?.name ?? t('item.workspace')
  const swatch = (
    <span className={`${s.swatch} ${workspace ? sw[workspace.swatch] : ''}`} aria-hidden="true">
      <Layers className={s.glyph} strokeWidth={1.75} />
    </span>
  )
  const button = (
    <ButtonBase
      ref={buttonRef}
      className={form === 'row' ? s.row : s.icon}
      data-testid={form === 'row' ? 'entry-workspace' : 'rail-workspace'}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={t('workspace.switcher', { name })}
      onClick={() => setOpen(true)}
    >
      {swatch}
      {form === 'row' && (
        <>
          <span className={s.name}>{name}</span>
          <ChevronsUpDown className={s.chev} strokeWidth={1.75} aria-hidden="true" />
        </>
      )}
    </ButtonBase>
  )
  return (
    <>
      {form === 'icon' ? <Tooltip content={name}>{button}</Tooltip> : button}
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={anchor}
          anchorPlace={form === 'icon' ? 'right-start' : 'below-start'}
          label={t('item.workspace')}
          minWidth="var(--entry-menu-w)"
          onClose={() => setOpen(false)}
        >
          <WorkspaceMenuRows
            onOpenOverview={() => pressStageItem(WORKSPACE_ITEM_ID)}
            onCreate={() => useWorkspacePalette.getState().setOpen(true)}
            onDone={() => setOpen(false)}
          />
        </Menu>
      )}
    </>
  )
}
