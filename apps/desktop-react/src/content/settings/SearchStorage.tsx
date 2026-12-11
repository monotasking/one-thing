import { useEffect, useRef } from 'react'
import { useQuery } from '../../data/kernel'
import { searchStatusQuery } from '../../data/search-catalog-source'
import {
  searchStorageQuery,
  shouldRemeasureStorage,
  storagePhaseOf,
} from '../../data/search-settings-source'
import { formatBytes } from '../../format/quantity'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import shared from './Settings.module.css'
import s from './SearchStorage.module.css'

export function SearchStorage() {
  const t = useT()
  const { data, error } = useQuery(searchStorageQuery)
  const vector = useQuery(searchStatusQuery).data?.vector

  useEffect(() => {
    void searchStorageQuery.ensure()
  }, [])

  const previousVector = useRef(vector)
  useEffect(() => {
    if (shouldRemeasureStorage(previousVector.current, vector)) searchStorageQuery.invalidate()
    previousVector.current = vector
  }, [vector])

  const phase = storagePhaseOf(data, error)

  return (
    <>
      {data === undefined ? null : (
        <>
          
          <Row labelKey="search.storageLexical" value={formatBytes(data.lexicalBytes + data.walBytes)} />
          <Row
            labelKey="search.storageVector"
            value={data.vectorBytes === undefined ? EM_DASH : formatBytes(data.vectorBytes)}
          />
          <Row labelKey="search.storageModel" value={formatBytes(data.modelBytes)} />
        </>
      )}

      <div className={`${shared.settingRow} ${s.total}`} data-testid="search-storage-total">
        <div className={shared.settingRowLabel}>{t('search.storageTotal')}</div>
        <div className={s.value}>
          {data === undefined
            ? t(phase === 'error' ? 'search.storageFailed' : 'search.storageMeasuring')
            : formatBytes(data.totalBytes)}
        </div>
      </div>

      
      {phase === 'error' && data !== undefined ? (
        <div className={shared.settingRowNote}>{t('search.storageFailed')}</div>
      ) : null}
    </>
  )
}

const EM_DASH = '—'

function Row({ labelKey, value }: { labelKey: MessageKey; value: string }) {
  const t = useT()
  return (
    <div className={shared.settingRow}>
      <div className={shared.settingRowLabel}>{t(labelKey)}</div>
      <div className={s.value}>{value}</div>
    </div>
  )
}
