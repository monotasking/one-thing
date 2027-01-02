import { Fragment, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronRight, Ellipsis, GripVertical, MicVocal, Play } from '../../components/icons'
import { AsyncButton } from '../../ui/AsyncButton'
import { ButtonBase } from '../../ui/ButtonBase'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { useListReorder } from '../../ui/list-reorder'
import { Menu, MenuItem, MenuSection } from '../../ui/Menu'
import { Spinner } from '../../ui/Spinner'
import { Tooltip } from '../../ui/Tooltip'
import { useMutation, useQuery } from '../../data/kernel'
import type { MusicProgrammeEntryDTO } from '@shared/ipc/music'
import type { MusicNowPlayingView } from '../../data/music-source'
import { musicBriefQuery, musicOps, musicProgrammeQuery } from '../../data/music-source'
import { copyText } from '../../services/clipboard'
import { useT } from '../../i18n'
import { labelColorsFor } from './record-geometry'
import { PROGRAMME_LIMIT, clockOf, firstError, splitTitle } from './turntable'
import s from '../MusicPanel.module.css'

interface RowMenu {
  entry: MusicProgrammeEntryDTO
  index: number
  x: number
  y: number
}

interface PlayNow {
  encryptedId: string
  error?: string
}

export function discStyle(title: string | undefined): CSSProperties {
  const colors = labelColorsFor(title ?? '')
  return { '--sleeve-light': colors.paper, '--sleeve-dark': colors.ink } as CSSProperties
}

export function ProgrammeSheet({
  nowPlaying,
  position,
  sideRoom,
}: {
  nowPlaying?: MusicNowPlayingView
  position?: number
  sideRoom?: number
} = {}) {
  const t = useT()
  const programme = useQuery(musicProgrammeQuery)
  const brief = useQuery(musicBriefQuery)
  const [historyOpen, setHistoryOpen] = useState(false)
  const request = useMutation(musicOps.request)
  const edit = useMutation(musicOps.programmeAction)
  const [song, setSong] = useState('')
  const [menu, setMenu] = useState<RowMenu | null>(null)
  const [playNow, setPlayNow] = useState<PlayNow | null>(null)
  const firing = useRef(false)

  const entries = programme.data?.entries ?? []
  const shown = entries.slice(0, PROGRAMME_LIMIT)
  const hidden = entries.length - shown.length
  const error = firstError(request, edit)
  const recent = brief.data?.recent ?? []
  const history = recent[0]?.title === nowPlaying?.title ? recent.slice(1) : recent
  const nowTitle = nowPlaying?.title
  const now = nowTitle ? splitTitle(nowTitle) : undefined
  const duration = nowPlaying?.duration
  const played =
    duration !== undefined && duration > 0 && position !== undefined
      ? Math.max(0, Math.min(1, position / duration))
      : 0

  const act = (entry: MusicProgrammeEntryDTO, action: Record<string, unknown>) =>
    void musicOps.programmeAction.run({ action: { encryptedId: entry.encryptedId, ...action } })

  const runPlayNow = async (entry: MusicProgrammeEntryDTO) => {
    if (firing.current) return
    firing.current = true
    const encryptedId = entry.encryptedId
    setPlayNow({ encryptedId })
    try {
      await musicOps.programmeAction.run({ action: { kind: 'promote', encryptedId } })
      const promoted = musicOps.programmeAction.get().error
      if (promoted) {
        setPlayNow({ encryptedId, error: promoted })
        return
      }
      await musicOps.next.run({})
      const advanced = musicOps.next.get().error
      setPlayNow(advanced ? { encryptedId, error: advanced } : null)
    } finally {
      firing.current = false
    }
  }

  const reorder = useListReorder({
    ids: shown.map((entry) => entry.encryptedId),
    onMove: (encryptedId, toIndex) =>
      void musicOps.programmeAction.run({ action: { kind: 'move', encryptedId, toIndex } }),
    labels: {
      handle: (index) => t('music.rowDrag', { position: index + 1 }),
      moved: (_from, to) => t('music.rowMoved', { position: to + 1, total: shown.length }),
    },
  })

  return (
    <section className={s.sheet} data-testid="music-programme-sheet">
      
      {now && (
        <>
          <h2 className={s.head}>{t('music.nowSection')}</h2>
          <ol className={s.list}>
            <li className={s.entry} data-now="true" data-testid="music-now-row">
              <span className={s.disc} style={discStyle(nowTitle)} aria-hidden="true" />
              <div className={s.entryText}>
                <span className={s.entryTitle}>
                  <span className={s.entryName}>{now.name || t('music.unknownTrack')}</span>
                  {now.artist && <span className={s.entryArtist}>{now.artist}</span>}
                </span>
              </div>
              
              <span className={s.eq} data-playing={nowPlaying?.playing ? 'true' : undefined} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              
              <span className={s.nowBar} aria-hidden="true">
                <i data-testid="music-now-progress" style={{ width: `${(played * 100).toFixed(2)}%` }} />
              </span>
            </li>
          </ol>
        </>
      )}

      <h2 className={s.head}>
        {entries.length > 0 ? t('music.programmeCount', { count: entries.length }) : t('music.programme')}
      </h2>

      {programme.phase === 'ready' && entries.length === 0 && <p className={s.none}>{t('music.programmeEmpty')}</p>}

      {shown.length > 0 && (
        <ol className={s.list} data-testid="music-programme" {...reorder.listProps}>
          {shown.map((entry, index) => {
            const { name, artist } = splitTitle(entry.title)
            const busy = playNow?.encryptedId === entry.encryptedId && playNow.error === undefined
            const failed = playNow?.encryptedId === entry.encryptedId ? playNow.error : undefined
            const flipBefore = sideRoom !== undefined && sideRoom > 0 && index === sideRoom
            return (
              <Fragment key={entry.encryptedId}>
              {flipBefore && (
                <li className={s.flipLine} data-testid="music-flip-line" aria-hidden="true">
                  {t('music.deckFlipAfter')}
                </li>
              )}
              <li
                className={s.entry}
                data-music-entry={entry.encryptedId}
                {...reorder.itemProps(entry.encryptedId)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ entry, index, x: e.clientX, y: e.clientY })
                }}
              >
                
                <IconButton
                  icon={GripVertical}
                  size="xs"
                  testId={`music-entry-drag:${entry.encryptedId}`}
                  {...reorder.handleProps(entry.encryptedId, index)}
                />
                
                <span className={s.disc} style={discStyle(entry.title)}>
                  <ButtonBase
                    className={s.discPlay}
                    aria-label={t('music.rowPlayNow', { name })}
                    data-testid={`music-entry-play:${entry.encryptedId}`}
                    disabled={busy}
                    onClick={() => void runPlayNow(entry)}
                  >
                    
                    {busy ? <Spinner /> : <Play className={s.discPlayIcon} aria-hidden="true" />}
                  </ButtonBase>
                </span>
                <div className={s.entryText}>
                  <span className={s.entryTitle}>
                    <span className={s.entryName}>{name}</span>
                    
                    {entry.say && (
                      <Tooltip content={entry.say}>
                        {/* eslint-disable jsx-a11y/no-noninteractive-tabindex --
                          * 这枚记号**要够得着**:提示只在悬停 / 聚焦时出现,不进 Tab 序
                          * 就等于键盘用户永远读不到那句话。它不是控件(按下去什么都不发生),
                          * 所以也不许报成 button —— 报成钮才是真的说谎。role="img" + 一个
                          * 名字是「一个有名字的记号」该有的报法,这条规则看的是 role 交不交互,
                          * 看不见「这里挂着一只提示」。 */}
                        <span
                          className={s.sayMark}
                          role="img"
                          tabIndex={0}
                          aria-label={t('music.rowSayMark', { say: entry.say })}
                          data-testid={`music-entry-say:${entry.encryptedId}`}
                        >
                          <MicVocal aria-hidden="true" />
                        </span>
                        {/* eslint-enable jsx-a11y/no-noninteractive-tabindex */}
                      </Tooltip>
                    )}
                    {artist && <span className={s.entryArtist}>{artist}</span>}
                    {entry.note && <span className={s.entryNote}>{entry.note}</span>}
                  </span>
                  {entry.say && (
                    <Tooltip content={entry.say}>
                      <span className={s.entrySay}>{entry.say}</span>
                    </Tooltip>
                  )}
                  
                  {failed && (
                    <span className={s.entryBad} data-testid="music-entry-error">
                      {failed}
                    </span>
                  )}
                </div>
                <IconButton
                  icon={Ellipsis}
                  label={t('music.rowMore')}
                  size="xs"
                  testId={`music-entry-more:${entry.encryptedId}`}
                  onClick={(e) => {
                    const box = e.currentTarget.getBoundingClientRect()
                    setMenu({ entry, index, x: box.right, y: box.bottom })
                  }}
                />
              </li>
              </Fragment>
            )
          })}
        </ol>
      )}
      {hidden > 0 && <p className={s.meta}>{t('music.programmeMore', { count: hidden })}</p>}

      
      {history.length > 0 && (
        <>
          <h2 className={s.head}>
            <ButtonBase
              className={s.historyToggle}
              aria-expanded={historyOpen}
              data-testid="music-history-toggle"
              onClick={() => setHistoryOpen((open) => !open)}
            >
              <ChevronRight className={s.historyChevron} aria-hidden="true" />
              {t('music.deckHistory')}
            </ButtonBase>
          </h2>
          {historyOpen && (
            <ol className={s.list} data-testid="music-history">
              {history.map((spin) => {
                const { name, artist } = splitTitle(spin.title)
                return (
                  <li key={`${spin.at}:${spin.title}`} className={s.entry} data-past="true">
                    <span className={s.disc} style={discStyle(spin.title)} aria-hidden="true" />
                    <div className={s.entryText}>
                      <span className={s.entryTitle}>
                        <span className={s.entryName}>{name}</span>
                        {artist && <span className={s.entryArtist}>{artist}</span>}
                      </span>
                    </div>
                    {spin.verdict && (
                      <span className={s.verdict} data-verdict={spin.verdict}>
                        {t(spin.verdict === 'love' ? 'music.deckLoved' : 'music.deckSkipped')}
                      </span>
                    )}
                    {spin.durationS !== undefined && <span className={s.entryDur}>{clockOf(spin.durationS)}</span>}
                  </li>
                )
              })}
            </ol>
          )}
        </>
      )}

      <form
        className={s.formRow}
        onSubmit={(e) => {
          e.preventDefault()
          const text = song.trim()
          if (!text) return
          void musicOps.request.run({ song: text }).then(() => {
            if (!musicOps.request.get().error) setSong('')
          })
        }}
      >
        <Input
          value={song}
          onValueChange={setSong}
          placeholder={t('music.requestPlaceholder')}
          aria-label={t('music.requestPlaceholder')}
          data-testid="music-song"
        />
        <AsyncButton
          action={musicOps.request}
          pendingLabel={t('common.working')}
          type="submit"
          disabled={song.trim() === ''}
          data-testid="music-request"
        >
          {t('music.request')}
        </AsyncButton>
      </form>

      {programme.error && <p className={s.bad}>{programme.error}</p>}
      
      {error && error !== playNow?.error && (
        <p className={s.bad} data-testid="music-programme-error">
          {error}
        </p>
      )}

      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={t('music.rowMore')}>
          <MenuSection>{splitTitle(menu.entry.title).name}</MenuSection>
          <MenuItem disabled={menu.index === 0} onClick={() => act(menu.entry, { kind: 'promote' })}>
            {t('music.rowPromote')}
          </MenuItem>
          <MenuItem disabled={menu.index === 0} onClick={() => act(menu.entry, { kind: 'move', toIndex: menu.index - 1 })}>
            {t('music.rowUp')}
          </MenuItem>
          <MenuItem
            disabled={menu.index >= entries.length - 1}
            onClick={() => act(menu.entry, { kind: 'move', toIndex: menu.index + 1 })}
          >
            {t('music.rowDown')}
          </MenuItem>
          <MenuItem onClick={() => void copyText(menu.entry.title)}>{t('music.rowCopy')}</MenuItem>
          <MenuItem danger onClick={() => act(menu.entry, { kind: 'remove' })}>
            {t('music.rowRemove')}
          </MenuItem>
        </Menu>
      )}
    </section>
  )
}
