import type { MusicHostDoingKind, MusicRadioState, MusicRuntimeState } from '@shared/ipc/music'
import type { MusicNowPlayingView } from '../../data/music-source'
import type { MessageKey } from '../../i18n'

export type HostStatusKind = 'asleep' | 'picking' | 'playing' | 'error' | 'awake' | MusicHostDoingKind

export type HostStatusLabel = { key: MessageKey } | { text: string }

export interface HostStatus {
  kind: HostStatusKind
  label: HostStatusLabel
}

export interface HostStatusInput {
  runtime?: MusicRuntimeState
  brief?: MusicRadioState
  nowPlaying?: MusicNowPlayingView
  logFailed?: boolean
}

const FIXED: Readonly<Record<'asleep' | 'picking' | 'playing' | 'error' | 'awake', MessageKey>> = {
  asleep: 'music.host.asleep',
  picking: 'music.host.picking',
  playing: 'music.host.playing',
  error: 'music.host.error',
  awake: 'music.host.awake',
}

function fixed(kind: keyof typeof FIXED): HostStatus {
  return { kind, label: { key: FIXED[kind] } }
}

export function deriveHostStatus({ runtime, brief, nowPlaying, logFailed = false }: HostStatusInput): HostStatus {
  if (runtime === undefined || runtime.setupStage !== 'ready') return fixed('asleep')
  if (brief?.active !== true) return fixed('asleep')
  const working = brief.host?.working ?? brief.djWorking === true
  const doing = brief.host?.doing
  if (working && doing) return { kind: doing.kind, label: { text: doing.label } }
  if (working) return fixed('picking')
  if (nowPlaying?.playing === true) return fixed('playing')
  if (brief.lastError || logFailed) return fixed('error')
  return fixed('awake')
}

export function hostStatusText(status: HostStatus, t: (key: MessageKey) => string): string {
  return 'key' in status.label ? t(status.label.key) : status.label.text
}
