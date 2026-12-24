import type { GitFileStatus } from '../../data/changes-source'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import s from './ChangedName.module.css'

const SAID: Readonly<Record<GitFileStatus, MessageKey>> = {
  modified: 'diff.statusM',
  added: 'diff.statusA',
  deleted: 'diff.statusD',
  renamed: 'diff.statusR',
  copied: 'diff.statusC',
  untracked: 'diff.statusU',
  conflicted: 'diff.statusX',
  typechange: 'diff.statusT',
}

export function ChangedName({ name, dir, change, from }: { name: string; dir: string; change: GitFileStatus; from: string | null }) {
  const t = useT()
  return (
    <span className={s.line}>
      <span className={s.name} data-change={change}>
        {name}
      </span>
      {dir && <span className={s.aside}>{dir}</span>}
      {from !== null && <span className={s.aside}>{t('diff.renamedFrom', { from })}</span>}
      <span className={change === 'conflicted' ? s.conflict : 'visually-hidden'}>{t(SAID[change])}</span>
    </span>
  )
}
