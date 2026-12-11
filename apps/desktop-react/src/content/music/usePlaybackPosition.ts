import { useEffect, useMemo, useState } from 'react'
import type { MusicNowPlayingView } from '../../data/music-source'
import { positionAt } from './turntable'

const TICK_MS = 250

export function usePlaybackPosition(now: MusicNowPlayingView | undefined): number | undefined {
  const sample = useMemo(
    () =>
      now && now.position !== undefined
        ?
          { position: now.position, duration: now.duration, playing: now.playing, sampledAt: now.sampledAt ?? Date.now() }
        : undefined,
    [now],
  )
  const [clock, setClock] = useState(() => Date.now())

  useEffect(() => {
    if (!sample?.playing) return
    setClock(Date.now())
    const id = window.setInterval(() => setClock(Date.now()), TICK_MS)
    return () => window.clearInterval(id)
  }, [sample])

  if (!sample) return undefined
  return positionAt(sample, Math.max(clock, sample.sampledAt))
}
