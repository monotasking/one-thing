import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from 'react'
import type { MusicRadioState, MusicRuntimeState } from '@shared/ipc/music'
import { useQuery } from '../../data/kernel'
import { musicLyricsQuery } from '../../data/music-source'
import type { MusicNowPlayingView, MusicProgrammeView } from '../../data/music-source'
import {
  petOps,
  useCurrentPetId,
  usePetHushedId,
  usePetVoiced,
  usePetLive,
  usePetRosterRig,
  usePetUtterance,
} from '../../data/pet-source'
import { useT } from '../../i18n'
import { findBuiltinPet } from '../../pets/builtin'
import { PetStage } from '../../pets/PetStage'
import type { PetStageHandle } from '../../pets/PetStage'
import type { PetGesture } from '../../pets/types'
import { ButtonBase } from '../../ui/ButtonBase'
import { PointerTrack } from '../../ui/drag'
import { FrameCoalescer } from '../../ui/frame-coalescer'
import { usePanelVisibility } from '../visibility'
import { currentRowAt, lyricRowsOf, lyricStateOf } from './lyrics-rows'
import { MUSIC_MOODS as MOODS } from './moods'
import { musicPetActivity } from './pet-activity'
import {
  angleAtPoint,
  angleForSide,
  bandAt,
  deckGeometry,
  labelColorsFor,
  needleAt,
  recordSideOf,
  sideAtAngle,
  sideProgress,
  svgRadiusAt,
} from './record-geometry'
import type { DeckGeometry, RecordSide } from './record-geometry'
import { browserFrames, SpinLoop } from './scene-controller'
import type { FrameSource } from './scene-controller'
import { clockOf, progressOf, splitTitle } from './turntable'
import s from './RecordDeck.module.css'

const DEFAULT_PET = findBuiltinPet('heidou')
function reportGesture(gesture: PetGesture): void {
  petOps[gesture.kind]()
}
const KEY_SEEK_S = 10


export interface RecordDeckProps {
  runtime?: MusicRuntimeState
  brief?: MusicRadioState
  nowPlaying?: MusicNowPlayingView
  nowError?: string
  programme?: MusicProgrammeView
  position: number | undefined
  wide: boolean
  onSeek: (seconds: number) => void
  onPlayEntry: (encryptedId: string) => void
  onOpen: (intent: string) => void
  opening?: boolean
  petRef?: Ref<PetStageHandle>
  restored?: boolean
  onPetOpen?: () => void
  petExpanded?: boolean
  hostStatus?: string
  listening?: boolean
  awaitingHost?: boolean
  frames?: FrameSource | null
  active?: boolean
}

export function RecordDeck({
  runtime,
  brief,
  nowPlaying,
  nowError,
  programme,
  position,
  wide,
  onSeek,
  onPlayEntry,
  onOpen,
  opening = false,
  restored = false,
  onPetOpen,
  petExpanded = false,
  hostStatus,
  petRef,
  listening = false,
  awaitingHost = false,
  frames,
  active = true,
}: RecordDeckProps) {
  const t = useT()
  const { visible } = usePanelVisibility()
  const title = nowPlaying?.title ?? ''
  const playing = nowPlaying?.playing === true
  const present = Boolean(title)
  const duration = nowPlaying?.duration
  const ready = nowPlaying !== undefined || nowError !== undefined
  const activity = musicPetActivity({ runtime, brief, nowPlaying, nowError, programme, awaitingHost })
  const off = activity === 'off'

  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const [geo, setGeo] = useState<DeckGeometry | null>(null)
  const measure = useCallback(() => {
    const el = surfaceRef.current
    if (!el || el.clientWidth <= 0 || el.clientHeight <= 0) return
    const next = deckGeometry(el.clientWidth, el.clientHeight, wide)
    setGeo((prev) => (prev && prev.width === next.width && prev.height === next.height && prev.R === next.R ? prev : next))
  }, [wide])
  useLayoutEffect(() => {
    if (active) measure()
  }, [measure, active])
  useEffect(() => {
    const el = surfaceRef.current
    if (typeof ResizeObserver !== 'function' || !el) return
    const frame = new FrameCoalescer(measure)
    const ro = new ResizeObserver(() => frame.schedule())
    ro.observe(el)
    return () => {
      ro.disconnect()
      frame.cancel()
    }
  }, [measure])

  const side = useMemo(
    () => recordSideOf({ nowTitle: title || undefined, nowDuration: duration, recent: brief?.recent, entries: programme?.entries }),
    [title, duration, brief?.recent, programme?.entries],
  )
  const progress = side ? sideProgress(side, position) : 0
  const armDeg = geo && side ? angleForSide(geo, progress) : 0

  const sideKey = side ? `${side.letter}:${side.bands[0]?.title ?? ''}` : ''
  const flip = useTurn(sideKey, Boolean(side))
  const swap = useTurn(title, present)

  const discRef = useRef<HTMLDivElement | null>(null)
  const warpRef = useRef<HTMLDivElement | null>(null)
  const [spin] = useState(
    () =>
      new SpinLoop(frames === undefined ? browserFrames() : frames, (deg) => {
        const warp = warpRef.current
        if (!warp) return
        const a = (deg * Math.PI) / 180
        warp.style.setProperty('--warp-deg', `${(Math.sin(a) * 7).toFixed(2)}deg`)
        warp.style.setProperty('--warp-o', (0.62 + 0.3 * Math.sin(a * 2 + 0.8)).toFixed(3))
      }),
  )
  useEffect(() => {
    spin.attach([discRef.current])
    return () => spin.dispose()
  }, [spin])
  const placed = useRef(false)
  useEffect(() => {
    if (!ready) return
    spin.set(playing, !placed.current)
    placed.current = true
  }, [spin, ready, playing])

  const [docHidden, setDocHidden] = useState(() => typeof document !== 'undefined' && document.hidden)
  useEffect(() => {
    const onChange = () => setDocHidden(document.hidden)
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  useLayoutEffect(() => {
    spin.setSuspended(!visible || docHidden || !active)
  }, [spin, visible, docHidden, active])

  const seekable = present && !restored && side !== null && duration !== undefined && duration > 0 && position !== undefined
  const armRef = useRef<HTMLDivElement | null>(null)
  const tipRef = useRef<HTMLSpanElement | null>(null)
  const trackRef = useRef<PointerTrack | null>(null)
  const [dragging, setDragging] = useState(false)
  useEffect(
    () => () => {
      trackRef.current?.dispose()
      trackRef.current = null
    },
    [],
  )

  const onGrab = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const surface = surfaceRef.current
      const arm = armRef.current
      const tip = tipRef.current
      if (e.button !== 0 || !seekable || !geo || !side || !surface || !arm || !tip) return
      e.preventDefault()
      const box = surface.getBoundingClientRect()
      const g = geo
      const min = angleForSide(g, side.bands[side.current].start / side.total)
      const max = angleForSide(g, 1)
      let deg = armDeg
      const paint = (next: number) => {
        deg = Math.min(max, Math.max(min, next))
        arm.style.setProperty('--arm-drag-deg', `${deg}deg`)
        const hit = bandAt(side, sideAtAngle(g, deg))
        const band = side.bands[hit.index]
        const at = needleAt({ ...g, L: g.L + g.R * 0.28 }, deg)
        tip.style.left = `${at.x}px`
        tip.style.top = `${at.y}px`
        tip.textContent = t('music.deckArmTip', {
          side: side.letter,
          n: hit.index + 1,
          name: splitTitle(band.title).name || band.title,
          time: clockOf(hit.index === side.current ? hit.seconds : 0),
        })
      }
      setDragging(true)
      tip.hidden = false
      paint(deg)
      const finish = () => {
        trackRef.current = null
        setDragging(false)
        tip.hidden = true
        arm.style.removeProperty('--arm-drag-deg')
      }
      trackRef.current?.dispose()
      trackRef.current = PointerTrack.open(e.currentTarget, e.pointerId, {
        move: (ev) => paint(angleAtPoint(g, ev.clientX - box.left, ev.clientY - box.top)),
        end: () => {
          const hit = bandAt(side, sideAtAngle(g, deg))
          const band = side.bands[hit.index]
          if (hit.index === side.current) onSeek(Math.round(hit.seconds))
          else if (band.encryptedId) onPlayEntry(band.encryptedId)
          finish()
        },
        cancel: finish,
      })
    },
    [armDeg, geo, onPlayEntry, onSeek, seekable, side, t],
  )

  const onArmKey = useCallback(
    (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      const step = e.key === 'ArrowRight' ? KEY_SEEK_S : e.key === 'ArrowLeft' ? -KEY_SEEK_S : 0
      if (!step || !seekable || duration === undefined || position === undefined) return
      e.preventDefault()
      onSeek(Math.round(Math.min(duration, Math.max(0, position + step))))
    },
    [duration, onSeek, position, seekable],
  )

  const lyrics = useQuery(musicLyricsQuery)
  const lyricsFor = lyricStateOf(present ? title : undefined, lyrics.data)
  const lyricState =
    lyricsFor === 'loading' && restored ? 'none' : lyricsFor === 'loading' && lyrics.error !== undefined ? 'failed' : lyricsFor
  const lines = useMemo(() => (lyricState === 'ready' ? (lyrics.data?.lines ?? []) : []), [lyricState, lyrics.data])
  const rows = useMemo(() => lyricRowsOf(lines, duration), [lines, duration])
  const current = currentRowAt(rows, position)
  const lyricsRef = useRef<HTMLOListElement | null>(null)
  const landedFor = useRef<string | null>(null)
  const [jump, setJump] = useState(true)
  useLayoutEffect(() => {
    const list = lyricsRef.current
    if (!active) {
      landedFor.current = null
      return
    }
    if (!list || !geo) return
    const row = list.querySelector<HTMLElement>(`[data-lyric-index='${Math.max(0, current)}']`)
    if (!row || row.offsetHeight === 0) return
    const first = landedFor.current !== title
    landedFor.current = title
    setJump(first)
    list.style.setProperty('--lyrics-y', `${geo.anchorY - (row.offsetTop + row.offsetHeight / 2)}px`)
  }, [current, rows, geo, title, active])
  const lyricNote: { key: 'music.lyricsLoading' | 'music.lyricsEmpty' | 'music.lyricsFailed'; faint: boolean } | null =
    lyricState === 'loading'
      ? { key: 'music.lyricsLoading', faint: true }
      : lyricState === 'empty' || (lyricState === 'ready' && rows.length === 0)
        ? { key: 'music.lyricsEmpty', faint: false }
        : lyricState === 'failed'
          ? { key: 'music.lyricsFailed', faint: false }
          : null
  const startingName = !present && brief?.active === true && brief.starting ? splitTitle(brief.starting).name || brief.starting : undefined

  usePetLive()
  const petId = useCurrentPetId()
  const pet = (petId !== undefined ? findBuiltinPet(petId) : undefined) ?? DEFAULT_PET
  const rosterRig = usePetRosterRig(pet?.id)
  const backendSaid = usePetUtterance()
  const utterance = backendSaid?.utterance ?? null
  const hushedId = usePetHushedId()
  const hushed = backendSaid !== null && backendSaid.id === hushedId
  const voicedFact = usePetVoiced()
  const voiced = backendSaid !== null && voicedFact !== null && voicedFact.id === backendSaid.id ? voicedFact : null

  const { name, artist } = splitTitle(title)
  const colors = present ? labelColorsFor(title) : undefined
  const surfaceStyle = (
    geo
      ? {
          '--deck-r': geo.R,
          '--deck-l': `${geo.L}px`,
          '--deck-d': `${geo.D}px`,
          '--deck-rx': `${geo.rx}px`,
          '--deck-ry': `${geo.ry}px`,
          '--deck-px': `${geo.px}px`,
          '--deck-py': `${geo.py}px`,
          '--deck-lx': `${geo.lyricsLeft}px`,
          '--deck-lr': `${geo.lyricsRight}px`,
          '--deck-ay': `${geo.anchorY}px`,
          '--pet-anchor-x': `${geo.petX}px`,
          '--pet-anchor-bottom': `${geo.petBottom}px`,
          '--pet-scale': String(geo.petScale),
          '--fan-x': `${geo.petX + 30 * geo.petScale}px`,
          '--fan-scale': String(geo.petScale),
        }
      : {}
  ) as CSSProperties
  const recStyle = (
    colors
      ? { '--label-paper': colors.paper, '--label-ink': colors.ink }
      : { '--label-paper': 'var(--music-deck-label-idle-paper)', '--label-ink': 'var(--music-deck-label-idle-ink)' }
  ) as CSSProperties

  return (
    <div
      ref={surfaceRef}
      className={s.surface}
      style={surfaceStyle}
      data-wide={wide ? 'true' : undefined}
      data-off={off ? 'true' : undefined}
      data-testid="music-deck"
    >
      <div className={s.roomLight} aria-hidden="true" />
      <div
        className={s.rec}
        style={recStyle}
        data-flip={flip}
        data-swap={swap}
        data-testid="music-record"
        data-side={side?.letter}
      >
        <div className={s.rim} aria-hidden="true" />
        <div ref={discRef} className={s.disc} aria-hidden="true">
          {geo && side && <Bands side={side} />}
          <div className={s.paper} />
        </div>
        {geo && side && <BandMarks side={side} geo={geo} />}
        <div className={s.sheen} aria-hidden="true" />
        <div ref={warpRef} className={s.warp} aria-hidden="true" />
        <div className={s.labelText} aria-live="polite" data-testid="music-label">
          <div className={s.labelUp}>
            <p className={s.title} data-testid="music-now-title">
              {present ? name || t('music.unknownTrack') : t('music.deckStation')}
            </p>
          </div>
          <div className={s.labelDown}>
            <span className={s.artist}>{present ? artist : off ? t('music.deckOff') : ''}</span>
            {side && brief?.active === true && (
              <span className={s.sideMark} data-testid="music-side">
                {t('music.deckSide', { side: side.letter, n: side.current + 1, total: side.bands.length })}
              </span>
            )}
          </div>
        </div>
        <div className={s.spindle} aria-hidden="true" />
      </div>

      <div className={s.pivot} aria-hidden="true" />
      <div
        ref={armRef}
        className={s.arm}
        style={{ '--arm-deg': `${armDeg}deg` } as CSSProperties}
        data-lifted={!playing || dragging ? 'true' : undefined}
        data-dragging={dragging ? 'true' : undefined}
      >
        <span className={s.weight} aria-hidden="true" />
        <span className={s.hub} aria-hidden="true" />
        <span className={s.tube} aria-hidden="true" />
        <span className={s.head} aria-hidden="true">
          <span className={s.shell} />
          <span className={s.cartridge} />
          <span className={s.lift} />
        </span>
        <ButtonBase
          className={s.grab}
          role="slider"
          tabIndex={seekable ? 0 : -1}
          aria-label={t('music.armLabel')}
          aria-valuemin={0}
          aria-valuemax={duration ?? 0}
          aria-valuenow={position !== undefined ? Math.round(position) : 0}
          aria-valuetext={position !== undefined ? progressOf(position, duration) : undefined}
          aria-disabled={seekable ? undefined : true}
          onPointerDown={onGrab}
          onKeyDown={onArmKey}
          data-testid="music-arm"
        />
      </div>

      <div className={s.lyricsWin} role="group" aria-label={t('music.lyrics')} data-testid="music-lyrics">
        <ol ref={lyricsRef} className={s.lyrics} data-jump={jump ? 'true' : undefined}>
          {rows.map((row, index) => {
            const label = row.interlude
              ? t(index === 0 ? 'music.deckIntro' : index === rows.length - 1 ? 'music.deckOutro' : 'music.deckInterlude')
              : row.text
            return (
              <li key={`${row.at}:${index}`}>
                <ButtonBase
                  className={s.line}
                  data-lyric-index={index}
                  data-current={index === current ? 'true' : undefined}
                  data-past={index < current ? 'true' : undefined}
                  data-gap={row.interlude ? 'true' : undefined}
                  tabIndex={off ? -1 : undefined}
                  onClick={() => onSeek(Math.round(row.at))}
                >
                  {label}
                </ButtonBase>
              </li>
            )
          })}
        </ol>
      </div>
      {off && (
        <div className={s.invite} data-testid="music-invite">
          <p className={s.inviteAsk}>{t('music.deckInvite')}</p>
          <div className={s.moods}>
            {MOODS.map((mood) => (
              <ButtonBase
                key={mood.id}
                className={s.mood}
                disabled={opening}
                aria-busy={opening || undefined}
                data-testid={`music-mood-${mood.id}`}
                onClick={() => onOpen(t(mood.intent))}
              >
                {t(mood.label)}
              </ButtonBase>
            ))}
          </div>
        </div>
      )}
      {!off && startingName && (
        <p className={s.note} data-testid="music-starting">
          {t('music.deckStarting', { name: startingName })}
        </p>
      )}
      {!off && lyricNote && (
        <p
          className={s.note}
          data-faint={lyricNote.faint ? 'true' : undefined}
          data-testid={lyricNote.key === 'music.lyricsLoading' ? 'music-lyrics-loading' : lyricNote.key === 'music.lyricsFailed' ? 'music-lyrics-failed' : 'music-lyrics-empty'}
        >
          {t(lyricNote.key)}
        </p>
      )}

      <div className={s.fan} data-show={activity === 'busy' ? 'true' : undefined} aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <div className={s.perch}>
        
        {ready && pet && hostStatus ? (
          <span className={s.hostSign} data-testid="music-host-status">
            {hostStatus}
          </span>
        ) : null}
        {ready && pet && (
          <PetStage
            key={pet.id}
            ref={petRef}
            manifest={pet}
            rig={rosterRig}
            activity={activity}
            listening={listening}
            utterance={utterance}
            hushed={hushed}
            voiced={voiced}
            size="stage"
            onGesture={reportGesture}
            onOpen={onPetOpen}
            expanded={petExpanded}
          />
        )}
      </div>
      <span ref={tipRef} className={s.tip} hidden aria-hidden="true" />
    </div>
  )
}

function Bands({ side }: { side: RecordSide }) {
  return (
    <svg className={s.discSvg} viewBox="0 0 200 200">
      {side.bands.slice(1).map((band) => {
        const r = svgRadiusAt(band.start / side.total)
        return (
          <g key={`${band.start}:${band.title}`}>
            <circle className={s.gap} cx="100" cy="100" r={r.toFixed(2)} />
            <circle className={s.gapShade} cx="100" cy="100" r={(r + 1.2).toFixed(2)} />
          </g>
        )
      })}
    </svg>
  )
}

function BandMarks({ side, geo }: { side: RecordSide; geo: DeckGeometry }) {
  const band = side.bands[side.current]
  const r0 = svgRadiusAt(band.start / side.total)
  const r1 = svgRadiusAt((band.start + band.seconds) / side.total)
  return (
    <svg className={s.fixedSvg} viewBox="0 0 200 200" aria-hidden="true">
      <circle className={s.glow} cx="100" cy="100" r={((r0 + r1) / 2).toFixed(2)} strokeWidth={Math.max(0, r0 - r1).toFixed(2)} />
      {side.bands.map((b, i) => {
        if (i <= side.current || !b.talk) return null
        const at = needleAt(geo, angleForSide(geo, b.start / side.total))
        return (
          <circle
            key={`${b.start}:${b.title}`}
            className={s.talkDot}
            cx={(((at.x - geo.rx) / geo.D) * 200).toFixed(1)}
            cy={(((at.y - geo.ry) / geo.D) * 200).toFixed(1)}
            r="2.4"
            data-testid="music-talk-dot"
          />
        )
      })}
    </svg>
  )
}

function useTurn(key: string, live: boolean): 'a' | 'b' | undefined {
  const [state, setState] = useState<{ key: string; turn: 'a' | 'b' | undefined }>({ key, turn: undefined })
  if (live && key !== state.key) {
    const seen = state.key !== ''
    setState({ key, turn: seen ? (state.turn === 'a' ? 'b' : 'a') : undefined })
  } else if (!live && state.key !== '') {
    setState({ key: '', turn: state.turn })
  }
  return state.turn
}
