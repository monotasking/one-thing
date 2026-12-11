import { useEffect, useState } from 'react'
import { Heart, ListMusic, Pause, Play, SkipForward, Volume2 } from '../../components/icons'
import { useMutation, useQuery } from '../../data/kernel'
import { musicBriefQuery, musicOps, musicPlaybackOp, setMusicPlaying, useMusicPlaybackNotice } from '../../data/music-source'
import { useT } from '../../i18n'
import { IconButton } from '../../ui/IconButton'
import { Slider } from '../../ui/Slider'
import { clockOf, firstError, progressOf } from './turntable'
import s from './DeckRow.module.css'

export function DeckRow({
  title,
  playing,
  restored = false,
  everPlayed = true,
  volume,
  position,
  duration,
  playRef,
  playlistRef,
  playlistOpen,
  onTogglePlaylist,
  onLiked,
  refilling = false,
  onWaitForDj,
  onError,
}: {
  title: string | undefined
  playing: boolean
  restored?: boolean
  everPlayed?: boolean
  volume?: number
  position: number | undefined
  duration: number | undefined
  playRef: { current: HTMLButtonElement | null }
  playlistRef: { current: HTMLButtonElement | null }
  playlistOpen: boolean
  onTogglePlaylist: () => void
  onLiked?: () => void
  refilling?: boolean
  onWaitForDj?: () => void
  onError: (message: string | undefined) => void
}) {
  const t = useT()
  const brief = useQuery(musicBriefQuery)
  const open = useMutation(musicOps.open)
  const radioResume = useMutation(musicOps.radioResume)
  const playback = useMutation(musicPlaybackOp)
  const playbackNotice = useMusicPlaybackNotice()
  const next = useMutation(musicOps.next)
  const like = useMutation(musicOps.like)
  const seek = useMutation(musicOps.seek)
  const [liked, setLiked] = useState<ReadonlySet<string>>(() => new Set())

  const radio = brief.data?.active ?? false
  const present = Boolean(title)
  const isLiked = title !== undefined && liked.has(title)
  const error =
    firstError(open, radioResume, playback, next, like, seek) ??
    (playbackNotice === 'disagreed' ? t('music.playerDisagrees') : undefined)
  useEffect(() => onError(error), [error, onError])

  const play = restored
    ? { label: t('music.deckContinue'), run: () => void musicOps.radioResume.run({}), busy: radioResume.pending }
    : present
    ?
      { label: t(playing ? 'music.pause' : 'music.resume'), run: () => setMusicPlaying(!playing), busy: false }
    : radio
      ? { label: t('music.resume'), run: () => void musicOps.radioResume.run({}), busy: radioResume.pending }
      : { label: t('music.deckOpen'), run: () => void musicOps.open.run({ intent: '' }), busy: open.pending }

  return (
    <div className={s.row} data-testid="music-row">
      <div className={s.seek}>
        <span className={s.clock}>{clockOf(present && position !== undefined ? position : 0)}</span>
        <Slider
          value={present && duration !== undefined && position !== undefined ? Math.min(position, duration) : 0}
          disabled={!present || restored}
          min={0}
          max={duration ?? 0}
          label={t('music.seekLabel')}
          format={(value) => progressOf(value, duration)}
          testId="music-seek"
          onCommit={(value) => void musicOps.seek.run({ position: Math.round(value) })}
        />
        <span className={s.clock}>{clockOf(present && duration !== undefined ? duration : 0)}</span>
      </div>

      <div className={s.keys}>
        <span className={s.start}>
          <IconButton
            icon={Heart}
            label={t(isLiked ? 'music.liked' : 'music.like')}
            testId="music-like"
            pressed={isLiked}
            disabled={like.pending || isLiked || !present || restored}
            aria-busy={like.pending || undefined}
            onClick={() => {
              if (!title) return
              void musicOps.like.run({}).then(() => {
                if (musicOps.like.get().error) return
                setLiked((prev) => new Set(prev).add(title))
                onLiked?.()
              })
            }}
          />
        </span>
        <span className={s.middle}>
          <IconButton
            ref={playRef}
            icon={present && playing ? Pause : Play}
            label={play.label}
            size="lg"
            solid
            testId="music-play"
            disabled={play.busy || !everPlayed}
            aria-busy={play.busy || undefined}
            onClick={play.run}
          />
          <IconButton
            icon={SkipForward}
            label={t(radio ? 'music.skip' : 'music.next')}
            testId="music-next"
            disabled={next.pending || !present || restored}
            aria-busy={next.pending || undefined}
            onClick={() => {
              if (refilling) onWaitForDj?.()
              void musicOps.next.run({})
            }}
          />
        </span>
        <span className={s.end}>
          <span className={s.volume}>
            <Volume2 className={s.volumeIcon} aria-hidden="true" />
            <Slider
              value={volume ?? 0}
              min={0}
              max={100}
              label={t('music.volumeLabel')}
              testId="music-volume"
              onCommit={(level) => void musicOps.volume.run({ level: Math.round(level) })}
            />
          </span>
          <IconButton
            ref={playlistRef}
            icon={ListMusic}
            label={t('music.playlist')}
            testId="music-playlist-toggle"
            aria-haspopup="dialog"
            aria-expanded={playlistOpen}
            onClick={onTogglePlaylist}
          />
        </span>
      </div>
    </div>
  )
}
