import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FocusScope } from '../focus/FocusScope'
import { useMutation, useQuery } from '../data/kernel'
import {
  musicBriefQuery,
  musicNowPlayingQuery,
  musicOps,
  musicProgrammeQuery,
  musicRuntimeQuery,
  musicTellOp,
  useMusicLive,
} from '../data/music-source'
import type { MusicRadioState } from '@shared/ipc/music'
import type { MusicNowPlayingView } from '../data/music-source'
import { useT } from '../i18n'
import type { PetStageHandle } from '../pets/PetStage'
import { DeckRow } from './music/DeckRow'
import { HostDrawer } from './music/HostDrawer'
import type { HostDrawerTalk } from './music/HostDrawer'
import { deriveHostStatus, hostStatusText } from './music/host-status'
import { LoginGate, MusicHeader, NowLine, StatusBanner, useStatusAnnouncer } from './music/MusicFrame'
import { PlaylistDrawer } from './music/PlaylistDrawer'
import type { RecordDeckProps } from './music/RecordDeck'
import { stationRefilling } from './music/pet-activity'
import { recordSideOf, SIDE_CAP } from './music/record-geometry'
import { MUSIC_DEFAULT_SECTION, MUSIC_SECTIONS, MUSIC_SETUP_SECTION } from './music/sections'
import type { MusicSectionContext } from './music/sections'
import { deriveMusicStatus } from './music/status'
import { useMusicPanelForm } from './music/panel-width'
import { useHostTalk } from './music/useHostTalk'
import { usePlaybackPosition } from './music/usePlaybackPosition'
import s from './MusicPanel.module.css'

export function MusicPanel({
  initialPlaylistOpen = false,
  initialSection,
}: {
  initialPlaylistOpen?: boolean
  initialSection?: string
} = {}) {
  const t = useT()
  useMusicLive()
  const runtime = useQuery(musicRuntimeQuery)
  const now = useQuery(musicNowPlayingQuery)
  const brief = useQuery(musicBriefQuery)
  const programme = useQuery(musicProgrammeQuery)
  const playRef = useRef<HTMLButtonElement | null>(null)
  const playlistRef = useRef<HTMLButtonElement | null>(null)
  const petRef = useRef<PetStageHandle | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const lastPlayed = brief.data?.lastPlayed
  const restored = useMemo(() => restoredNowPlaying(now.data, lastPlayed), [now.data, lastPlayed])
  const shown = restored ?? now.data
  const position = usePlaybackPosition(shown)
  const form = useMusicPanelForm(panelRef)
  const talk = useHostTalk()
  const [playlistOpen, setPlaylistOpen] = useState(initialPlaylistOpen)
  const [hostOpen, setHostOpen] = useState(false)
  const [rowError, setRowError] = useState<string | undefined>(undefined)

  const state = runtime.data
  const needsSetup = state !== undefined && state.setupStage !== 'ready'
  const unreachable = state === undefined && (runtime.error !== undefined || runtime.phase === 'ready')

  const [chosen, setChosen] = useState<string | null>(initialSection ?? null)
  const section = chosen ?? (needsSetup ? MUSIC_SETUP_SECTION : MUSIC_DEFAULT_SECTION)
  const wasSetup = useRef(needsSetup)
  useEffect(() => {
    if (wasSetup.current && !needsSetup && state !== undefined) setChosen((cur) => (cur === MUSIC_SETUP_SECTION ? null : cur))
    wasSetup.current = needsSetup
  }, [needsSetup, state])
  const navigate = useCallback((id: string) => setChosen(id), [])
  const visited = useRef<Set<string>>(new Set())
  visited.current.add(section)
  const title = shown?.title
  const radioOn = brief.data?.active === true

  const openHost = useCallback(() => {
    setPlaylistOpen(false)
    setHostOpen(true)
  }, [])
  const closeHost = useCallback(() => setHostOpen(false), [])
  const openOp = useMutation(musicOps.open)
  const hostTalk = useMemo<HostDrawerTalk>(
    () => ({
      value: talk.text,
      onChange: talk.setText,
      onSend: () => {
        const words = talk.text.trim()
        if (!words) return
        if (radioOn) talk.send()
        else {
          talk.setText('')
          void musicOps.open.run({ intent: words })
        }
      },
      action: radioOn ? musicTellOp : musicOps.open,
      error: radioOn ? talk.error : openOp.error,
      echo: radioOn ? talk.echo : null,
    }),
    [talk, radioOn, openOp.error],
  )

  const seek = useCallback((seconds: number) => void musicOps.seek.run({ position: seconds }), [])
  const playEntry = useCallback((encryptedId: string) => {
    void musicOps.programmeAction.run({ action: { kind: 'promote', encryptedId } }).then(() => {
      if (!musicOps.programmeAction.get().error) void musicOps.next.run({})
    })
  }, [])
  const onLiked = useCallback(() => petRef.current?.love(), [])
  const openStation = useCallback((intent: string) => void musicOps.open.run({ intent }), [])
  const opening = openOp.pending

  const refilling = stationRefilling(brief.data, programme.data)
  const known = brief.data !== undefined && programme.data !== undefined
  const wasRefilling = useRef<boolean | null>(null)
  useEffect(() => {
    if (!known) return
    if (refilling && wasRefilling.current === false) petRef.current?.mutter('busy')
    wasRefilling.current = refilling
  }, [known, refilling])
  const onWaitForDj = useCallback(() => petRef.current?.mutter('busy'), [])
  const closePlaylist = useCallback(() => setPlaylistOpen(false), [])

  const side = recordSideOf({
    nowTitle: title,
    nowDuration: shown?.duration,
    recent: brief.data?.recent,
    entries: programme.data?.entries,
  })
  const sideRoom = side ? SIDE_CAP - side.current - 1 : undefined

  const error = state?.lastError ? t('music.backendError', { message: state.lastError }) : (now.error ?? rowError ?? talk.error)
  const status = deriveMusicStatus({
    runtime: state,
    runtimeUnreachable: unreachable,
    brief: brief.data,
    nowPlaying: shown,
    restored: restored !== undefined,
    opening,
    refilling,
    error,
  })
  useStatusAnnouncer(status)
  const hostStatus = hostStatusText(deriveHostStatus({ runtime: state, brief: brief.data, nowPlaying: shown }), t)

  const deck: RecordDeckProps = {
    runtime: state,
    brief: brief.data,
    nowPlaying: shown,
    restored: restored !== undefined,
    nowError: now.error,
    programme: programme.data,
    position,
    wide: form.wide,
    onSeek: seek,
    onPlayEntry: playEntry,
    onOpen: openStation,
    opening,
    petRef,
    listening: radioOn && talk.typing,
    awaitingHost: radioOn && talk.waiting,
    onPetOpen: openHost,
    petExpanded: hostOpen,
    hostStatus,
  }
  const ctx: MusicSectionContext = {
    runtime: state,
    brief: brief.data,
    programme: programme.data,
    nowPlaying: shown,
    position,
    radioOn,
    loggedIn: state?.setupStage === 'ready',
    status,
    talk,
    navigate,
    deck,
    active: true,
  }

  return (
    <FocusScope
      scope="music"
      rootRef={panelRef}
      restingTarget={() => playRef.current}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.panel} data-testid="music-panel" data-section={section}>
          <MusicHeader
            sections={MUSIC_SECTIONS}
            current={section}
            onNavigate={navigate}
            runtime={state}
            setupSection={MUSIC_SETUP_SECTION}
          />
          <StatusBanner status={status} onNavigate={navigate} />
          <div className={s.scroller}>
            <div className={s.layout}>
              {MUSIC_SECTIONS.filter((row) => visited.current.has(row.id)).map((row) => (
                <section
                  key={row.id}
                  className={s.section}
                  data-layout={row.layout}
                  data-testid={row.layout === 'fill' ? 'music-player' : undefined}
                  data-music-section={row.id}
                  aria-label={t(row.labelKey)}
                  hidden={row.id !== section}
                >
                  {row.requiresLogin && needsSetup && state ? (
                    <LoginGate runtime={state} sectionLabel={t(row.labelKey)} onLogin={() => navigate(MUSIC_SETUP_SECTION)} />
                  ) : (
                    row.render(row.id === section ? ctx : { ...ctx, active: false })
                  )}
                </section>
              ))}
            </div>
          </div>

          {!needsSetup && (
            <footer className={s.playerBar} data-testid="music-player-bar">
              <NowLine title={title} status={status} onNavigate={navigate} />
              <DeckRow
                title={title}
                playing={shown?.playing ?? false}
                restored={restored !== undefined}
                everPlayed={shown?.title !== undefined || (radioOn && brief.data?.canResume === true)}
                volume={brief.data?.volume}
                position={position}
                duration={shown?.duration}
                playRef={playRef}
                playlistRef={playlistRef}
                playlistOpen={playlistOpen}
                onTogglePlaylist={() => {
                  setHostOpen(false)
                  setPlaylistOpen((open) => !open)
                }}
                onLiked={onLiked}
                refilling={refilling}
                onWaitForDj={onWaitForDj}
                onError={setRowError}
              />
            </footer>
          )}

          {!needsSetup && playlistOpen && (
            <PlaylistDrawer
              form={form.drawer}
              onClose={closePlaylist}
              nowPlaying={now.data}
              position={position}
              radioOn={radioOn}
              sideRoom={sideRoom}
            />
          )}

          {hostOpen && (
            <HostDrawer
              form={form.drawer}
              onClose={closeHost}
              runtime={state}
              brief={brief.data}
              nowPlaying={shown}
              talk={hostTalk}
              onGoSetup={() => {
                setHostOpen(false)
                navigate(MUSIC_SETUP_SECTION)
              }}
            />
          )}
        </div>
      )}
    </FocusScope>
  )
}

function restoredNowPlaying(
  now: MusicNowPlayingView | undefined,
  last: MusicRadioState['lastPlayed'],
): MusicNowPlayingView | undefined {
  if (now?.title || !last) return undefined
  return {
    playing: false,
    status: 'paused',
    title: last.title,
    position: last.position,
    ...(last.durationS !== undefined ? { duration: last.durationS } : {}),
    queueLength: 0,
    currentIndex: 0,
  }
}
