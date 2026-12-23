import { memo } from 'react'
import { sessionSidebar } from '../data/sessions-sidebar'
import { useT } from '../i18n'
import { useBackendHas } from '../platform/backend-capabilities'
import { useStageStore } from '../stage/store'
import type { StageEntryGroup, StageItemSpec } from '../stage/types'
import { IconButton } from '../ui/IconButton'
import { Separator } from '../ui/Separator'
import { StatusDot } from '../ui/StatusDot'
import { useEntries, useEntry } from './entries/use-entry'
import { Search, SquarePen } from './icons'
import { SettingsButton } from './SidebarFoot'
import { startNewSession, startSessionSearch } from './sidebar-commands'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import s from './AppStrip.module.css'

export function AppStrip() {
  const t = useT()
  const shown = useStageStore((st) => st.sidebar.collapsed)
  const hasSpaces = useBackendHas()('spaces')
  return (
    <nav
      className={s.strip}
      aria-label={t('sidebar.strip')}
      data-testid="app-strip"
      data-shown={shown || undefined}
      data-tip-land="right"
      inert={!shown || undefined}
    >
      <div className={s.inner}>
        <IconButton
          icon={SquarePen}
          size="md"
          label={t(sessionSidebar() ? 'sessionSidebar.newChat' : 'expose.newSession')}
          testId="strip-new-session"
          onClick={startNewSession}
        />
        <IconButton
          icon={Search}
          size="md"
          label={t('sessionSidebar.search')}
          testId="strip-search"
          onClick={startSessionSearch}
        />
        <Separator className={s.sep} />
        <StripEntries group="session" />
        <Separator className={s.sep} />
        <StripEntries group="global" />
        <span className={s.space} />
        <SettingsButton testId="rail-settings" />
        {hasSpaces && <WorkspaceSwitcher form="icon" />}
      </div>
    </nav>
  )
}

function StripEntries({ group }: { group: StageEntryGroup }) {
  return useEntries(group).map((item) => <StripEntry key={item.id} item={item} />)
}

const StripEntry = memo(function StripEntry({ item }: { item: StageItemSpec }) {
  const entry = useEntry(item)
  return (
    <span className={s.slot}>
      <IconButton
        icon={entry.icon}
        size="md"
        label={entry.title}
        pressed={entry.on}
        testId={`rail-${item.id}`}
        onClick={entry.press}
        onContextMenu={entry.onContextMenu}
        onPointerDown={entry.onPointerDown}
      />
      {entry.dot && <StatusDot tone="info" className={s.mark} data-entry-dot="" />}
    </span>
  )
})
