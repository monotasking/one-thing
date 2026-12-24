import { useEffect } from 'react'
import { useQuery } from '../../data/kernel'
import type { Query } from '../../data/kernel'
import { useT } from '../../i18n'
import s from './CompareView.module.css'

function Picture({ query, label }: { query: Query<string | null>; label: string }) {
  const t = useT()
  const { data, error } = useQuery(query)
  useEffect(() => void query.ensure(), [query])
  return (
    <div className={s.pictureCell} data-testid="compare-picture">
      {data ? <img className={s.picture} src={data} alt={label} /> : (error || data === null) && <p className={s.saidLine}>{error ?? t('compare.pictureUnreadable')}</p>}
    </div>
  )
}

export function ComparePictures({ before, after }: { before: Query<string | null> | null; after: Query<string | null> | null }) {
  const t = useT()
  return (
    <div className={s.pictures}>
      {before && <Picture query={before} label={t('compare.beforeSide')} />}
      {after && <Picture query={after} label={t('compare.afterSide')} />}
    </div>
  )
}
