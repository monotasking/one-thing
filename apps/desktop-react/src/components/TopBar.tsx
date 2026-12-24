import { useStageStore } from '../stage/store'
import { Separator } from '../ui/Separator'
import { NavigateArrows } from '../workbench/NavigateArrows'
import { TopBarLeafActions, TopBarLeafTabs } from '../workbench/TopBarTabs'
import { BranchSwitcher } from '../content/git/BranchSwitcher'
import { SessionSchedule } from '../automation/SessionSchedule'
import { SessionEntries } from './SessionEntries'
import { SidebarToggleButton } from './SidebarToggle'
import s from './TopBar.module.css'

export function TopBar() {
  const sidebarCollapsed = useStageStore((st) => st.sidebar.collapsed)
  return (
    <header className={s.bar} data-testid="topbar" data-tip-land="bottom">
      <div className={s.traffic} data-testid="topbar-traffic" data-nodrop="" aria-hidden="true" />
      {sidebarCollapsed && (
        <div className={s.lead} data-testid="topbar-lead" data-nodrop="">
          <SidebarToggleButton place="topbar" />
          <NavigateArrows />
          <Separator orientation="vertical" className={s.sep} />
        </div>
      )}
      <TopBarLeafTabs />
      <div className={s.trailing} data-testid="topbar-trailing" data-nodrop="">
        <SessionSchedule />
        <BranchSwitcher />
        <TopBarLeafActions />
        <SessionEntries />
      </div>
    </header>
  )
}
