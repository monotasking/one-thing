import { useT } from '../../i18n'
import { HelpTip } from '../../ui/HelpTip'
import s from './WorkspaceOverview.module.css'

export function WorkspaceHeader() {
  const t = useT()
  return (
    <div className={s.titleRow}>
      <h2 className={s.title}>{t('item.workspace')}</h2>
      <HelpTip content={t('workspace.scopeNote')} />
    </div>
  )
}
