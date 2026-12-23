import type { GitChangedFile } from '../../data/git-source'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import s from './GitPanel.module.css'

type Change = GitChangedFile['change']

const LETTER: Readonly<Record<Change, string>> = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', copied: 'C', typechange: 'T' }

const NAME: Readonly<Record<Change, MessageKey>> = {
  modified: 'diff.statusM',
  added: 'diff.statusA',
  deleted: 'diff.statusD',
  renamed: 'diff.statusR',
  copied: 'diff.statusC',
  typechange: 'diff.statusT',
}

export function ChangeLetter({ change }: { change: Change }) {
  const t = useT()
  return (
    <>
      <span className={s.letter} data-change={change} aria-hidden="true">
        {LETTER[change]}
      </span>
      <span className="visually-hidden">{t(NAME[change])}</span>
    </>
  )
}

export function LineCounts({ lines }: { lines: GitChangedFile['lines'] }) {
  if (!lines || lines.binary) return null
  return (
    <span className={s.counts}>
      {lines.added > 0 && <span className={s.added}>{`+${lines.added}`}</span>}
      {lines.deleted > 0 && <span className={s.deleted}>{`−${lines.deleted}`}</span>}
    </span>
  )
}
