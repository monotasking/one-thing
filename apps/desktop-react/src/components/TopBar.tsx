import { useShelfOpen } from '../stage/shelf-toggle'
import { Separator } from '../ui/Separator'
import { NavigateArrows } from '../workbench/NavigateArrows'
import { TopBarLeafActions, TopBarLeafTabs } from '../workbench/TopBarTabs'
import { BranchSwitcher } from '../content/git/BranchSwitcher'
import { SessionSchedule } from '../automation/SessionSchedule'
import { ComputerHolder } from '../content/computer/ComputerHolder'
import { SessionEntries } from './SessionEntries'
import { LeftShelfToggle, ShelfToggle } from './ShelfToggle'
import s from './TopBar.module.css'

export function TopBar() {
  const leftShelfOpen = useShelfOpen('left')
  return (
    <header className={s.bar} data-testid="topbar" data-tip-land="bottom">
      <div className={s.traffic} data-testid="topbar-traffic" data-nodrop="" aria-hidden="true" />
      {!leftShelfOpen && (
        <div className={s.lead} data-testid="topbar-lead" data-nodrop="">
          <LeftShelfToggle place="topbar" />
          <NavigateArrows />
          <Separator orientation="vertical" className={s.sep} />
        </div>
      )}
      <TopBarLeafTabs />
      <div className={s.trailing} data-testid="topbar-trailing" data-nodrop="">
        <ComputerHolder />
        <SessionSchedule />
        <BranchSwitcher />
        <TopBarLeafActions />
        <SessionEntries />
        <Separator orientation="vertical" className={s.sep} />
        <div className={s.shelves} data-testid="topbar-shelves">
          <ShelfToggle side="bottom" />
          <ShelfToggle side="right" />
        </div>
      </div>
    </header>
  )
}
