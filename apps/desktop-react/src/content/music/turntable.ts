

export interface SplitTitle {
  name: string
  artist: string
}

export function splitTitle(title: string | undefined): SplitTitle {
  const text = (title ?? '').trim()
  const at = text.lastIndexOf(' - ')
  if (at <= 0) return { name: text, artist: '' }
  return { name: text.slice(0, at).trim(), artist: text.slice(at + 3).trim() }
}


export interface PlaybackSample {
  position: number
  duration: number | undefined
  playing: boolean
  sampledAt: number
}

export function positionAt(sample: PlaybackSample, now: number): number {
  const base = Math.max(0, sample.position)
  if (!sample.playing) return base
  const moved = base + Math.max(0, now - sample.sampledAt) / 1000
  return sample.duration !== undefined ? Math.min(sample.duration, moved) : moved
}

export function lyricIndexAt(lines: readonly { at: number }[], position: number): number {
  let index = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].at <= position) index = i
    else break
  }
  return index
}


export const PROGRAMME_LIMIT = 50

export function clockOf(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(whole / 60)
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`
}

export function progressOf(position: number, duration: number | undefined): string {
  return duration === undefined ? clockOf(position) : `${clockOf(position)} / ${clockOf(duration)}`
}

export function firstError(...snapshots: readonly { error?: string }[]): string | undefined {
  for (const snapshot of snapshots) if (snapshot.error) return snapshot.error
  return undefined
}
