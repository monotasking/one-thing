import type { MusicNowPlayingView } from './music-source'


export interface PlaybackIntent {
  playing: boolean
  ackTicket?: number
}

export interface PlaybackReconcile {
  view: MusicNowPlayingView
  intent: PlaybackIntent | null
  disagreed: boolean
}

export function positionOf(view: MusicNowPlayingView, at: number): number {
  const base = Math.max(0, view.position)
  if (!view.playing || view.sampledAt === undefined) return base
  const moved = base + Math.max(0, at - view.sampledAt) / 1000
  return view.duration !== undefined ? Math.min(view.duration, moved) : moved
}

export function withPlaying(view: MusicNowPlayingView, playing: boolean, at: number = Date.now()): MusicNowPlayingView {
  if (view.playing === playing) return view
  return { ...view, playing, status: playing ? 'playing' : 'paused', position: positionOf(view, at), sampledAt: at }
}

export function reconcilePlayback(
  fetched: MusicNowPlayingView,
  ticket: number,
  intent: PlaybackIntent | null,
): PlaybackReconcile {
  if (!intent) return { view: fetched, intent: null, disagreed: false }
  if (!fetched.title) return { view: fetched, intent: null, disagreed: false }
  const authoritative = intent.ackTicket !== undefined && ticket > intent.ackTicket
  if (authoritative) {
    return { view: fetched, intent: null, disagreed: fetched.playing !== intent.playing }
  }
  return { view: withPlaying(fetched, intent.playing), intent, disagreed: false }
}
