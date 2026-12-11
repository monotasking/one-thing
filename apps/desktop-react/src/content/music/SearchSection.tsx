import { useState } from 'react'
import type { MusicSearchRecordDTO } from '@shared/ipc/music'
import { Search } from '../../components/icons'
import { useMutation } from '../../data/kernel'
import { musicPickOp, musicSearchOp } from '../../data/music-source'
import { useT } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Input } from '../../ui/Input'
import { discStyle } from './ProgrammeSheet'
import { MUSIC_RADIO_SECTION } from './section-ids'
import s from './MusicFrame.module.css'
import panel from '../MusicPanel.module.css'

export const MUSIC_SEARCH_LIMIT = 30

function songOf(record: MusicSearchRecordDTO): string {
  return record.artist ? `${record.title} ${record.artist}` : record.title
}

export function SearchSection({ radioOn, navigate }: { radioOn: boolean; navigate: (id: string) => void }) {
  const t = useT()
  const search = useMutation(musicSearchOp)
  const pick = useMutation(musicPickOp)
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<{ query: string; records: MusicSearchRecordDTO[] } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)

  const run = () => {
    const term = query.trim()
    if (!term) return
    void musicSearchOp.run({ query: term }).then((records) => {
      if (records) setAnswer({ query: term, records })
    })
  }

  const records = answer?.records ?? []
  const shown = records.slice(0, MUSIC_SEARCH_LIMIT)

  return (
    <div className={s.page} data-testid="music-section-search">
      <form
        className={s.formRow}
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
      >
        <Input
          value={query}
          onValueChange={setQuery}
          prefix={<Search className={s.inputIcon} aria-hidden="true" />}
          placeholder={t('music.search.placeholder')}
          aria-label={t('music.search.placeholder')}
          data-testid="music-search-input"
        />
        <AsyncButton type="submit" variant="primary" action={musicSearchOp} pendingLabel={t('music.search.searching')} disabled={!query.trim()} data-testid="music-search-submit">
          {t('music.search.submit')}
        </AsyncButton>
      </form>
      
      {radioOn ? null : <p className={s.hint}>{t('music.search.hintOff')}</p>}

      {search.error ? <p className={s.bad} data-testid="music-search-error">{search.error}</p> : null}
      {pick.error ? (
        <p className={s.bad} data-testid="music-pick-error">
          {t('music.search.pickFailed', { name: picked ?? '', message: pick.error })}
        </p>
      ) : null}

      {answer === null ? null : records.length === 0 ? (
        <p className={s.hint} data-testid="music-search-empty">{t('music.search.empty', { query: answer.query })}</p>
      ) : (
        <>
          <ul className={s.results} aria-label={t('music.search.results', { query: answer.query })} data-testid="music-search-results">
            {shown.map((record, index) => {
              const song = songOf(record)
              const blocked = record.playFlag === false
              return (
                <li key={`${index}:${song}`} className={s.result} data-blocked={blocked || undefined}>
                  <span className={panel.disc} style={discStyle(record.title)} aria-hidden="true" />
                  <span className={s.resultText}>
                    <span className={s.resultTitle}>{record.title}</span>
                    {record.artist ? <span className={s.resultArtist}>{record.artist}</span> : null}
                  </span>
                  {blocked ? (
                    <span className={s.resultNote}>{t('music.search.blocked')}</span>
                  ) : (
                    <AsyncButton
                      size="sm"
                      action={musicPickOp}
                      pendingKey={song}
                      pendingLabel={t('common.working')}
                      aria-label={t(radioOn ? 'music.search.requestOne' : 'music.search.openWithOne', { name: record.title })}
                      data-testid="music-search-pick"
                      onClick={() => {
                        setPicked(record.title)
                        void musicPickOp
                          .run({ song, radioOn, intent: t('music.search.openIntent', { song }) })
                          .then(() => {
                            if (!radioOn && !musicPickOp.get().error) navigate(MUSIC_RADIO_SECTION)
                          })
                      }}
                    >
                      {t(radioOn ? 'music.search.request' : 'music.search.openWith')}
                    </AsyncButton>
                  )}
                </li>
              )
            })}
          </ul>
          {records.length > MUSIC_SEARCH_LIMIT ? <p className={s.hint}>{t('music.search.capped', { count: MUSIC_SEARCH_LIMIT })}</p> : null}
        </>
      )}
    </div>
  )
}
