import { useRef, useState } from 'react'
import { useStore } from 'zustand'
import { recentFolders } from '../automation/FolderButton'
import { Folder, FolderOpen } from '../components/icons'
import { useHomeDir } from '../data/home-dir'
import { useSessionsSource } from '../data/sessions-source'
import { sessionSidebar, type SessionSidebarBackend } from '../data/sessions-sidebar'
import { findSession, projectNameOf } from '../expose/projection'
import { useT } from '../i18n'
import { Menu, MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { PathText } from '../ui/PathText'
import { TabButton } from '../ui/Tabs'
import { Tooltip } from '../ui/Tooltip'
import type { ContentRef } from '../workbench/kinds'
import { useBindWorkdir, useNewSessionWorkdir } from './files/bind-workdir'
import { sessionHomeOf } from './session-home'
import { isNewAutomationRef, sessionIdOfRef } from './session-ref'
import s from './SessionDirTab.module.css'

const LISTED = 12

export function useSessionDir(sessionId: string) {
  const known = useSessionsSource((st) => findSession(st.sessions, sessionId) !== undefined)
  const bound = useBindWorkdir(sessionId)
  const fresh = useNewSessionWorkdir()
  const { canPick, ...dir } = sessionId === '' ? fresh : bound
  return { ...dir, choosable: sessionHomeOf(sessionId) === null && (sessionId === '' || known) && canPick }
}

export function SessionDirTab({ contentRef }: { contentRef: ContentRef }) {
  return isNewAutomationRef(contentRef) ? null : <DirTab sessionId={sessionIdOfRef(contentRef) ?? ''} />
}

function DirTab({ sessionId }: { sessionId: string }) {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { cwd, pending, pick, choose, choosable } = useSessionDir(sessionId)
  const backend = sessionSidebar()
  if (!choosable) return null
  const tab = (
    <TabButton
      ref={button}
      icon="Folder"
      text={cwd ? projectNameOf(cwd) : t('composer.workdirUnset')}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-busy={pending || undefined}
      disabled={pending}
      data-testid="session-dir"
      onClick={() => setOpen((shown) => !shown)}
    />
  )
  const close = () => setOpen(false)
  return (
    <>
      {cwd && !open ? <Tooltip content={t('composer.workdir', { path: cwd })}>{tab}</Tooltip> : tab}
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={() => button.current?.getBoundingClientRect() ?? null}
          owner={button}
          label={t('files.bindTitle')}
          minWidth="var(--session-dir-menu-w)"
          className={s.menu}
          onClose={close}
        >
          {backend ? (
            <RecentDirs backend={backend} cwd={cwd} onPick={(dir) => {
              close()
              if (dir !== cwd) choose(dir)
            }} />
          ) : null}
          <MenuItem
            icon={FolderOpen}
            testId="session-dir-other"
            onClick={() => {
              close()
              pick()
            }}
          >
            {t('files.otherDir')}
          </MenuItem>
        </Menu>
      )}
    </>
  )
}

function RecentDirs({
  backend,
  cwd,
  onPick,
}: {
  backend: SessionSidebarBackend
  cwd: string | null
  onPick: (dir: string) => void
}) {
  const t = useT()
  const home = useHomeDir()
  useStore(backend.store, (state) => state.dirs)
  const recent = recentFolders(backend).slice(0, LISTED)
  const dirs = cwd === null || recent.includes(cwd) ? recent : [cwd, ...recent]
  if (dirs.length === 0) return null
  return (
    <>
      <MenuSection>{t('files.recentDirs')}</MenuSection>
      {dirs.map((dir) => (
        <MenuItem key={dir} icon={Folder} checked={dir === cwd} onClick={() => onPick(dir)}>
          <span className={s.dir}>
            <span className={s.name}>{projectNameOf(dir)}</span>
            <span className={s.path}>
              <PathText path={dir} home={home} dir />
            </span>
          </span>
        </MenuItem>
      ))}
      <MenuSeparator />
    </>
  )
}
