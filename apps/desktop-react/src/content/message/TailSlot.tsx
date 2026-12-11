import { useEffect, useRef, useState } from 'react'
import { composerSink } from '../../composer/sink'
import { exitMs, STALL_HARD_MS, STALL_SOFT_MS } from '../../components/motion'
import { formatDuration } from '../../format/quantity'
import { useT } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import c from './MessageChrome.module.css'
import s from './TailSlot.module.css'


export const READOUT_TICK_MS = 100

export function elapsedMs(startedAt: number, now: number): number {
  const ms = Number.isFinite(startedAt) ? now - startedAt : 0
  return Math.max(0, ms)
}

export type ReadoutTone = 'live' | 'stalled' | 'stuck'

export function readoutTone(silentMs: number): ReadoutTone {
  if (silentMs > STALL_HARD_MS) return 'stuck'
  if (silentMs > STALL_SOFT_MS) return 'stalled'
  return 'live'
}

function useNow(tickMs: number, live: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) {
      setNow(Date.now())
      return
    }
    const timer = setInterval(() => setNow(Date.now()), tickMs)
    return () => clearInterval(timer)
  }, [tickMs, live])
  return now
}

export function StreamReadout({
  sessionId,
  startedAt,
  lastActivityAt,
  live = true,
}: {
  sessionId: string
  startedAt: number
  lastActivityAt?: number
  live?: boolean
}) {
  const t = useT()
  const now = useNow(READOUT_TICK_MS, live)

  const elapsed = formatDuration(elapsedMs(startedAt, now))
  const silentMs = elapsedMs(lastActivityAt ?? startedAt, now)
  const tone = readoutTone(silentMs)
  const line =
    tone === 'live'
      ? t('chat.streamReadout', { d: elapsed })
      : t('chat.streamStalled', { silent: formatDuration(silentMs), d: elapsed })

  return (
    <div className={c.readout} data-testid="chat-readout" data-tone={tone}>
      <span>{line}</span>
      {tone === 'stuck' && <span className={c.stuck}>{t('chat.streamStuck')}</span>}
      
      
      <ButtonBase
        className={c.ghost}
        data-testid="chat-stop"
        onClick={() => composerSink().abort(sessionId)}
      >
        {t('chat.stop')}
      </ButtonBase>
    </div>
  )
}

export type TailPhase = 'idle' | 'run' | 'leaving'

function useTailPhase(running: boolean): TailPhase {
  const [prevRunning, setPrevRunning] = useState(running)
  const [leaving, setLeaving] = useState(false)
  if (prevRunning !== running) {
    setPrevRunning(running)
    setLeaving(!running && exitMs() > 0)
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), exitMs())
    return () => clearTimeout(timer)
  }, [leaving])
  return running ? 'run' : leaving ? 'leaving' : 'idle'
}

export function TailSlot({
  sessionId,
  running,
  startedAt,
  lastActivityAt,
  pinned,
}: {
  sessionId: string
  running: boolean
  startedAt?: number
  lastActivityAt?: number
  pinned: boolean
}) {
  const t = useT()
  const phase = useTailPhase(running)
  const lastRunRef = useRef<{ startedAt?: number; lastActivityAt?: number }>({})
  if (running) lastRunRef.current = { startedAt, lastActivityAt }
  const shown = phase === 'run' ? { startedAt, lastActivityAt } : lastRunRef.current
  const alive = phase !== 'idle'
  const reachable = phase === 'run' && pinned
  return (
    <div
      className={s.overlay}
      data-pinned={pinned ? '' : undefined}
      data-tail-slot=""
      data-face={phase}
      data-testid="chat-tail-slot"
      inert={!reachable}
      aria-hidden={reachable ? undefined : true}
    >
      <div className={s.overlayRow}>
      {alive && (
        <div className={s.body} data-leaving={phase === 'leaving' || undefined}>
          
          <span className={s.indicator}>
            
            <span
              className={s.cursor}
              data-testid="chat-streaming"
              aria-label={t('chat.streaming')}
            />
          </span>
          {shown.startedAt !== undefined && (
            <StreamReadout
              sessionId={sessionId}
              startedAt={shown.startedAt}
              lastActivityAt={shown.lastActivityAt}
              live={phase === 'run'}
            />
          )}
        </div>
      )}
      </div>
    </div>
  )
}

export function TailSpacer() {
  return <div className={s.spacer} data-tail-spacer="" aria-hidden="true" />
}
