import { useCallback, useEffect, useRef, useState, type Ref } from 'react'
import { useT } from '../i18n'
import { pressStageItem } from '../stage/entries'
import { APPS_ITEM_ID, WORKSPACE_ITEM_ID } from '../stage/items'
import { ButtonBase } from '../ui/ButtonBase'
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu'
import { Tooltip } from '../ui/Tooltip'
import { WorkspaceMenuRows } from '../workspace/components/WorkspaceMenuRows'
import { useWorkspacePalette } from '../workspace/components/palette-hub'
import { currentWorkspace, projectWorkspaces } from '../workspace/projection'
import { useWorkspaceStore, useWorkspaceViews } from '../workspace/store'
import sw from '../workspace/swatch.module.css'
import { DEFAULT_SPACE_ID, type WorkspaceView } from '../workspace/types'
import { LayoutGrid } from './icons'
import s from './WorkspaceSwitcher.module.css'

function unreadWorkspace(name: string): WorkspaceView {
  const [view] = projectWorkspaces([{ id: DEFAULT_SPACE_ID, name, createdAt: 0 }], DEFAULT_SPACE_ID)
  return { ...view, initial: '' }
}

export function WorkspaceSwitcher() {
  const t = useT()
  const loaded = useWorkspaceViews()
  const views = loaded.length > 0 ? loaded : [unreadWorkspace(t('item.workspace'))]
  const switchTo = useWorkspaceStore((st) => st.switchTo)
  const [open, setOpen] = useState(false)
  const currentRef = useRef<HTMLButtonElement>(null)
  const anchor = useCallback(() => currentRef.current?.getBoundingClientRect() ?? null, [])
  const currentId = currentWorkspace(views)?.id
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [currentId, views.length])
  return (
    <>
      <div
        className={s.strip}
        role="group"
        aria-label={t('item.workspace')}
        data-testid="workspace-strip"
        onContextMenu={(e) => {
          e.preventDefault()
          setOpen(true)
        }}
      >
        {views.map((view) => (
          <SpaceButton
            key={view.id}
            view={view}
            buttonRef={view.isCurrent ? currentRef : undefined}
            open={open}
            onPress={(clicks) => {
              if (!view.isCurrent) switchTo(view.id)
              else if (clicks < 2) setOpen(true)
            }}
          />
        ))}
      </div>
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={anchor}
          anchorPlace="above-start"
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

interface SpaceButtonProps {
  view: WorkspaceView
  buttonRef: Ref<HTMLButtonElement> | undefined
  open: boolean
  onPress: (clicks: number) => void
}

function SpaceButton({ view, buttonRef, open, onPress }: SpaceButtonProps) {
  const t = useT()
  return (
    <Tooltip content={view.name}>
      <ButtonBase
        ref={buttonRef}
        className={`${s.space} ${sw[view.swatch]}`}
        data-testid={view.isCurrent ? 'entry-workspace' : `space-${view.id}`}
        aria-label={t('workspace.switcher', { name: view.name })}
        aria-current={view.isCurrent || undefined}
        aria-haspopup={view.isCurrent ? 'menu' : undefined}
        aria-expanded={view.isCurrent ? open : undefined}
        onClick={(e) => onPress(e.detail)}
      >
        <span className={s.swatch} aria-hidden="true">
          <span className={s.initial}>{view.initial}</span>
        </span>
      </ButtonBase>
    </Tooltip>
  )
}
