import { TopBarLeafActions, TopBarLeafTabs } from '../workbench/TopBarTabs'
import { BranchSwitcher } from '../content/git/BranchSwitcher'
import { TopBarShelfToggles } from './ShelfToggle'
import s from './TopBar.module.css'

export function TopBar() {
  return (
    <header className={s.bar} data-testid="topbar" data-tip-land="bottom">
      <div className={s.traffic} data-testid="topbar-traffic" data-nodrop="" aria-hidden="true" />
      <TopBarShelfToggles place="lead" className={s.lead} />
      <TopBarLeafTabs />
      <div className={s.trailing} data-testid="topbar-trailing" data-nodrop="">
        <BranchSwitcher />
        <TopBarLeafActions />
        <TopBarShelfToggles place="trailing" className={s.shelfToggles} />
      </div>
    </header>
  )
}
