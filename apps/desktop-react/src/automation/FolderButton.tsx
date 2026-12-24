import { useRef, useState } from 'react'
import { useStore } from 'zustand'
import { Folder, FolderOpen, MessageSquare } from '../components/icons'
import { pickDirectoryNative } from '../data/dialog-port'
import { sessionSidebar, type SessionSidebarBackend } from '../data/sessions-sidebar'
import { dirHeadOf, dirsByRecentUse } from '../expose/sidebar-model'
import { useT } from '../i18n'
import { canRunClientActions } from '../platform/host'
import { Button } from '../ui/Button'
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu'
import { Tooltip } from '../ui/Tooltip'
import s from './automation-settings.module.css'

const LISTED = 12

export function recentFolders(backend: SessionSidebarBackend): string[] {
  const { dirs, cards } = backend.store.getState()
  return dirs ? dirsByRecentUse(dirs.items, cards.values()) : []
}

export function FolderButton(props: { workdir: string | null; disabled?: boolean; onChange: (workdir: string | null) => void }) {
  const backend = sessionSidebar()
  return backend ? <FolderButtonBody backend={backend} {...props} /> : null
}

function FolderButtonBody({
  backend,
  workdir,
  disabled,
  onChange,
}: {
  backend: SessionSidebarBackend
  workdir: string | null
  disabled?: boolean
  onChange: (workdir: string | null) => void
}) {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  useStore(backend.store, (state) => state.dirs)
  const listed = open ? recentFolders(backend).slice(0, LISTED) : []
  const folders = workdir === null || listed.includes(workdir) ? listed : [workdir, ...listed]
  const Icon = workdir === null ? MessageSquare : Folder
  const pick = (next: string | null) => {
    setOpen(false)
    onChange(next)
  }
  const browse = async () => {
    setOpen(false)
    const picked = await pickDirectoryNative({ title: t('automation.folder'), defaultPath: workdir ?? undefined })
    if (picked.kind === 'picked') onChange(picked.path)
  }
  const chip = (
    <Button
      ref={button}
      className={s.setting}
      data-testid="automation-folder"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={workdir === null ? undefined : `${t('automation.folder')} ${workdir}`}
      disabled={disabled}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => setOpen((was) => !was)}
    >
      <Icon className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.text}>{workdir === null ? t('automation.noFolder') : dirHeadOf(workdir).name}</span>
    </Button>
  )
  return (
    <>
      {workdir === null ? chip : <Tooltip content={workdir}>{chip}</Tooltip>}
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={() => button.current?.getBoundingClientRect() ?? null}
          owner={button}
          label={t('automation.folder')}
          minWidth="var(--automation-menu-w)"
          onClose={() => setOpen(false)}
        >
          {folders.map((dir) => (
            <MenuItem key={dir} icon={Folder} checked={dir === workdir} onClick={() => pick(dir)}>
              {dirHeadOf(dir).name}
            </MenuItem>
          ))}
          {canRunClientActions() && (
            <MenuItem icon={FolderOpen} onClick={() => void browse()}>
              {t('automation.otherFolder')}
            </MenuItem>
          )}
          {(folders.length > 0 || canRunClientActions()) && <MenuSeparator />}
          <MenuItem icon={MessageSquare} checked={workdir === null} onClick={() => pick(null)}>
            {t('automation.noFolder')}
          </MenuItem>
        </Menu>
      )}
    </>
  )
}
