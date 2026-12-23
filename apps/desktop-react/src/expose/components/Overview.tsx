import type { RefObject } from 'react'
import { TriangleAlert } from '../../components/icons'
import { useT } from '../../i18n'
import { useSessionsList, useSessionsSource } from '../../data/sessions-source'
import { Rail } from './Rail'
import { SessionTree } from './SessionTree'
import { NavRows } from './NavRows'
import s from './Overview.module.css'

export function Overview({ treeRef }: { treeRef: RefObject<HTMLDivElement | null> }) {
  const { error } = useSessionsList()
  const sessions = useSessionsSource((st) => st.sessions)

  return (
    <div className={s.overview}>
      <Rail />
      <div className={s.main}>
        <NavRows />
        {error && sessions.length > 0 && <ListErrorLine error={error} />}
        <SessionTree treeRef={treeRef} />
      </div>
    </div>
  )
}

export function ListErrorLine({ error }: { error: string }) {
  const t = useT()
  return (
    <p className={s.error} role="status">
      <TriangleAlert className={s.errorIcon} aria-hidden="true" />
      <span>
        {t('expose.disconnectedTitle')}
        {' · '}
        {error}
      </span>
    </p>
  )
}
