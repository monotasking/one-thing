import type { MusicRadioState, MusicRuntimeState } from '@shared/ipc/music'
import type { MusicNowPlayingView } from '../../data/music-source'
import type { MessageKey } from '../../i18n'
import type { StatusDotTone } from '../../ui/StatusDot'
import { MUSIC_ACCOUNT_SECTION, MUSIC_RADIO_SECTION } from './section-ids'


export type MusicStatusKind =
  | 'connecting'
  | 'unreachable'
  | 'setupEnv'
  | 'setupCredentials'
  | 'setupLogin'
  | 'loginWaiting'
  | 'error'
  | 'opening'
  | 'starting'
  | 'playing'
  | 'refilling'
  | 'paused'
  | 'resumable'
  | 'stationIdle'
  | 'stationEmpty'
  | 'off'

export type MusicStatusAction =
  | { kind: 'section'; section: string; labelKey: MessageKey }
  | { kind: 'retry'; labelKey: MessageKey }
  | { kind: 'resume'; labelKey: MessageKey }

export interface MusicStatusRow {
  tone: StatusDotTone
  labelKey: MessageKey
  hintKey?: MessageKey
  banner: boolean
  ongoing?: boolean
  action?: MusicStatusAction
}

export { MUSIC_ACCOUNT_SECTION, MUSIC_RADIO_SECTION }

export const MUSIC_STATUS_TABLE: Readonly<Record<MusicStatusKind, MusicStatusRow>> = {
  connecting: { tone: 'idle', labelKey: 'music.status.connecting', banner: false, ongoing: true },
  unreachable: {
    tone: 'bad',
    labelKey: 'music.status.unreachable',
    hintKey: 'music.status.unreachableHint',
    banner: true,
    action: { kind: 'retry', labelKey: 'music.status.retry' },
  },
  setupEnv: {
    tone: 'warn',
    labelKey: 'music.status.setupEnv',
    hintKey: 'music.status.setupEnvHint',
    banner: false,
    action: { kind: 'section', section: MUSIC_ACCOUNT_SECTION, labelKey: 'music.status.goSetup' },
  },
  setupCredentials: {
    tone: 'warn',
    labelKey: 'music.status.setupCredentials',
    hintKey: 'music.status.setupCredentialsHint',
    banner: false,
    action: { kind: 'section', section: MUSIC_ACCOUNT_SECTION, labelKey: 'music.status.goSetup' },
  },
  setupLogin: {
    tone: 'warn',
    labelKey: 'music.status.setupLogin',
    hintKey: 'music.status.setupLoginHint',
    banner: false,
    action: { kind: 'section', section: MUSIC_ACCOUNT_SECTION, labelKey: 'music.status.goLogin' },
  },
  loginWaiting: {
    tone: 'info',
    labelKey: 'music.status.loginWaiting',
    hintKey: 'music.status.loginWaitingHint',
    banner: false,
    ongoing: true,
    action: { kind: 'section', section: MUSIC_ACCOUNT_SECTION, labelKey: 'music.status.goLogin' },
  },
  error: { tone: 'bad', labelKey: 'music.status.error', hintKey: 'music.status.errorHint', banner: true },
  opening: { tone: 'info', labelKey: 'music.status.opening', hintKey: 'music.status.openingHint', banner: true, ongoing: true },
  starting: { tone: 'info', labelKey: 'music.status.starting', banner: false, ongoing: true },
  playing: { tone: 'ok', labelKey: 'music.status.playing', banner: false },
  refilling: { tone: 'info', labelKey: 'music.status.refilling', hintKey: 'music.status.refillingHint', banner: true, ongoing: true },
  paused: { tone: 'idle', labelKey: 'music.status.paused', banner: false },
  resumable: {
    tone: 'idle',
    labelKey: 'music.status.resumable',
    hintKey: 'music.status.resumableHint',
    banner: false,
    action: { kind: 'resume', labelKey: 'music.deckContinue' },
  },
  stationIdle: {
    tone: 'idle',
    labelKey: 'music.status.stationIdle',
    hintKey: 'music.status.stationIdleHint',
    banner: false,
    action: { kind: 'resume', labelKey: 'music.radioResume' },
  },
  stationEmpty: {
    tone: 'warn',
    labelKey: 'music.status.stationEmpty',
    hintKey: 'music.status.stationEmptyHint',
    banner: true,
    action: { kind: 'section', section: MUSIC_RADIO_SECTION, labelKey: 'music.status.goRadio' },
  },
  off: {
    tone: 'off',
    labelKey: 'music.status.off',
    hintKey: 'music.status.offHint',
    banner: false,
    action: { kind: 'section', section: MUSIC_RADIO_SECTION, labelKey: 'music.status.goRadio' },
  },
}

export interface MusicStatusInput {
  runtime?: MusicRuntimeState
  runtimeUnreachable: boolean
  brief?: MusicRadioState
  nowPlaying?: MusicNowPlayingView
  restored: boolean
  opening: boolean
  refilling: boolean
  error?: string
}

export interface MusicStatus {
  kind: MusicStatusKind
  row: MusicStatusRow
  vars: Record<string, string>
}

function status(kind: MusicStatusKind, vars: Record<string, string> = {}): MusicStatus {
  return { kind, row: MUSIC_STATUS_TABLE[kind], vars }
}

export function deriveMusicStatus(input: MusicStatusInput): MusicStatus {
  const { runtime, brief, nowPlaying } = input
  if (runtime === undefined) return status(input.runtimeUnreachable ? 'unreachable' : 'connecting')
  switch (runtime.setupStage) {
    case 'env':
      return status('setupEnv')
    case 'credentials':
      return status('setupCredentials')
    case 'login':
      return status(runtime.login.status === 'waiting' ? 'loginWaiting' : 'setupLogin')
    default:
      break
  }
  if (input.error) return status('error', { message: input.error })
  if (input.opening) return status('opening')
  if (brief?.starting) return status('starting', { title: brief.starting })
  const title = nowPlaying?.title
  if (title && nowPlaying?.playing && !input.restored) return status('playing', { title })
  if (input.refilling) return status('refilling')
  if (title && input.restored) return status('resumable', { title })
  if (title) return status('paused', { title })
  if (brief?.active) return status(brief.canResume ? 'stationIdle' : 'stationEmpty')
  return status('off')
}
