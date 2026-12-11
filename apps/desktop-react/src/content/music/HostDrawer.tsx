import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { MusicHostLogRow, MusicRadioState, MusicRuntimeState } from '@shared/ipc/music'
import type { AsyncSource } from '../../data/kernel'
import { useQuery } from '../../data/kernel'
import { musicHostLogQuery, useMusicHostLog } from '../../data/music-source'
import type { MusicNowPlayingView } from '../../data/music-source'
import { useCurrentPetId, usePetRosterRig } from '../../data/pet-source'
import { useT } from '../../i18n'
import { findBuiltinPet } from '../../pets/builtin'
import { PetRigView } from '../../pets/rigs/PetRigView'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Card } from '../../ui/Card'
import { Dots } from '../../ui/Dots'
import { Drawer } from '../../ui/Drawer'
import { FrameCoalescer } from '../../ui/frame-coalescer'
import { Input } from '../../ui/Input'
import { StatusDot } from '../../ui/StatusDot'
import { AT_BOTTOM_EPS } from '../follow'
import { deriveHostStatus, hostStatusText } from './host-status'
import s from './HostDrawer.module.css'


export interface HostDrawerTalk {
  value: string
  onChange: (next: string) => void
  onSend: () => void
  action: AsyncSource
  error?: string
  echo: string | null
}

export interface HostDrawerProps {
  form: 'side' | 'sheet'
  onClose: () => void
  runtime?: MusicRuntimeState
  brief?: MusicRadioState
  nowPlaying?: MusicNowPlayingView
  talk: HostDrawerTalk
  onGoSetup: () => void
}

const DEFAULT_PET = findBuiltinPet('heidou')

export function HostDrawer({ form, onClose, runtime, brief, nowPlaying, talk, onGoSetup }: HostDrawerProps) {
  const t = useT()
  useMusicHostLog(brief?.hostSessionId)
  const log = useQuery(musicHostLogQuery)
  const petId = useCurrentPetId()
  const pet = (petId !== undefined ? findBuiltinPet(petId) : undefined) ?? DEFAULT_PET
  const rosterRig = usePetRosterRig(pet?.id)
  const name = pet ? t(pet.name) : ''

  const ready = runtime?.setupStage === 'ready'
  const radioOn = brief?.active === true
  const rows = log.data?.rows ?? []
  const firstLoad = log.phase === 'initial' && log.data === undefined && log.error === undefined
  const status = deriveHostStatus({ runtime, brief, nowPlaying, logFailed: log.error !== undefined && log.data === undefined })
  const host = brief?.host
  const working = radioOn && (host?.working ?? brief?.djWorking === true)
  const liveLabel = working ? (host?.doing?.label ?? t('music.host.picking')) : undefined
  const lastYou = [...rows].reverse().find((row) => row.kind === 'you')
  const echo = ready && talk.echo && (lastYou?.kind !== 'you' || lastYou.text !== talk.echo) ? talk.echo : null

  const bodyRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  useFollowBottom(bodyRef, `${log.dataRev}:${liveLabel ?? ''}:${echo ?? ''}`)

  const inputDisabled = !ready
  const sendDisabled = inputDisabled || firstLoad || !talk.value.trim()

  return (
    <Drawer
      form={form}
      fill
      title={name}
      label={t('music.host.label', { name })}
      onClose={onClose}
      testId="music-host"
      bodyRef={bodyRef}
      restingTarget={() => (inputDisabled ? null : inputRef.current)}
      lead={
        <span className={s.avatar}>
          <PetRigView rig={rosterRig ?? pet?.rig} pose="sitting" mouth="closed" />
        </span>
      }
      subtitle={<span data-testid="music-host-status-drawer">{hostStatusText(status, t)}</span>}
      footer={
        <>
          <form
            className={s.talk}
            onSubmit={(e) => {
              e.preventDefault()
              if (sendDisabled) return
              talk.onSend()
            }}
          >
            <Input
              ref={inputRef}
              value={talk.value}
              onValueChange={talk.onChange}
              placeholder={t(radioOn ? 'music.deckTalkOn' : 'music.deckTalkOff')}
              aria-label={t(radioOn ? 'music.deckTalkOn' : 'music.deckTalkOff')}
              disabled={inputDisabled}
              data-testid="music-host-input"
            />
            <AsyncButton type="submit" variant="primary" action={talk.action} pendingLabel={t('common.working')} disabled={sendDisabled} data-testid="music-host-send">
              {t('music.petSend')}
            </AsyncButton>
          </form>
          
          <p className={s.talkError} role="status" data-testid="music-host-talk-error">
            {talk.error ?? ''}
          </p>
        </>
      }
    >
      <div
        className={s.log}
        role="log"
        aria-label={t('music.host.log', { name })}
        aria-busy={firstLoad || undefined}
        data-testid="music-host-log"
      >
        {!ready ? (
          <div className={s.setup}>
            <p className={s.quiet}>{t('music.host.setup')}</p>
            <Button size="sm" onClick={onGoSetup} data-testid="music-host-go-setup">
              {t('music.host.goAccount')}
            </Button>
          </div>
        ) : firstLoad ? (
          <div aria-hidden="true" data-testid="music-host-skeleton">
            <div className={s.skel} />
            <div className={s.skel} />
            <div className={s.skel} />
          </div>
        ) : (
          <>
            {log.error !== undefined ? (
              <div className={s.failed} data-testid="music-host-log-error">
                <span className={s.failedText}>{log.error}</span>
                <AsyncButton size="sm" action={musicHostLogQuery} pendingLabel={t('common.working')} onClick={() => void musicHostLogQuery.refetch()} data-testid="music-host-log-retry">
                  {t('music.status.retry')}
                </AsyncButton>
              </div>
            ) : null}
            {log.data?.truncated ? (
              <p className={s.quiet} data-testid="music-host-truncated">
                {t('music.host.truncated')}
              </p>
            ) : null}
            {log.data !== undefined && rows.length === 0 && !echo && !liveLabel ? (
              <p className={s.quiet} data-testid="music-host-empty">
                {t('music.host.empty')}
              </p>
            ) : null}
            {rows.map((row) => (
              <HostRow key={row.id} row={row} />
            ))}
            {echo ? (
              <div className={s.you} data-kind="you" data-pending="true" data-testid="music-host-echo">
                <ClampText className={s.bubble} text={echo} />
              </div>
            ) : null}
            {liveLabel ? (
              <div className={s.live} data-testid="music-host-live">
                <span className={s.liveText}>{liveLabel}</span>
                <Dots />
              </div>
            ) : null}
          </>
        )}
      </div>
    </Drawer>
  )
}

function HostRow({ row }: { row: MusicHostLogRow }) {
  const t = useT()
  switch (row.kind) {
    case 'you':
      return (
        <div className={s.you} data-kind="you" data-testid="music-host-row">
          <ClampText className={s.bubble} text={row.text} />
        </div>
      )
    case 'nudge':
      return (
        <p className={s.nudge} data-kind="nudge" data-testid="music-host-row">
          {row.text}
        </p>
      )
    case 'host':
      return (
        <div className={s.host} data-kind="host" data-testid="music-host-row">
          <ClampText className={s.say} text={row.text} />
        </div>
      )
    case 'card':
      return (
        <Card className={s.tool} data-kind="card" data-failed={row.failed ? 'true' : undefined} data-testid="music-host-row">
          <p className={s.toolLabel}>
            {row.failed ? <StatusDot tone="bad" size="sm" label={t('music.host.failed')} /> : null}
            <span className={s.toolVerb}>{row.label}</span>
          </p>
          {row.detail ? <p className={s.toolDetail}>{row.detail}</p> : null}
          {row.songs?.length ? (
            <p className={s.songs}>
              {row.songs.map((song, i) => (
                <span key={`${i}:${song}`} className={s.song}>
                  {song}
                </span>
              ))}
            </p>
          ) : null}
        </Card>
      )
  }
}

function ClampText({ text, className }: { text: string; className: string }) {
  const t = useT()
  const ref = useRef<HTMLParagraphElement | null>(null)
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const measure = useCallback(() => {
    const el = ref.current
    if (!el || open) return
    setOver(el.scrollHeight - el.clientHeight > AT_BOTTOM_EPS)
  }, [open])
  useLayoutEffect(() => {
    measure()
  }, [measure, text])
  useEffect(() => {
    const el = ref.current
    if (typeof ResizeObserver !== 'function' || !el) return
    const frame = new FrameCoalescer(measure)
    const ro = new ResizeObserver(() => frame.schedule())
    ro.observe(el)
    return () => {
      ro.disconnect()
      frame.cancel()
    }
  }, [measure])
  return (
    <div className={className}>
      <p ref={ref} className={s.text} data-clamped={open ? undefined : 'true'}>
        {text}
      </p>
      {over ? (
        <ButtonBase className={s.more} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {t(open ? 'block.collapse' : 'block.expand')}
        </ButtonBase>
      ) : null}
    </div>
  )
}

function useFollowBottom(ref: RefObject<HTMLElement | null>, rev: string): void {
  const atBottom = useRef(true)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onScroll = () => {
      atBottom.current = el.scrollHeight - el.clientHeight - el.scrollTop <= AT_BOTTOM_EPS
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [ref])
  useLayoutEffect(() => {
    const el = ref.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [ref, rev])
}
