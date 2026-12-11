import { useEffect, useRef, useSyncExternalStore } from 'react'
import type {
  MusicHostDoingKind,
  MusicHostLog,
  MusicHostState,
  MusicLyrics,
  MusicNowPlaying,
  MusicProgrammeEntryDTO,
  MusicRadioState,
  MusicRuntimeState,
  MusicSearchRecordDTO,
} from '@shared/ipc/music'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import { createMutation, createQuery } from './kernel'
import type { Mutation, Query, Rollback } from './kernel'
import { appendInstallOutput, clearInstallOutput, resetInstallLog } from './music-setup-log'
import { noteHostReplied, resetHostReply } from './music-talk'
import { reconcilePlayback, withPlaying } from './music-playback'
import type { PlaybackIntent } from './music-playback'
import { musicPort } from './music-port'
import type { MusicResourceEvent } from './music-port'



export const MUSIC_SCHEME_PREFIX = 'music:'
export const MUSIC_RADIO_REF = 'music:radio'
export const MUSIC_PLAYER_REF = 'music:player'
export const MUSIC_PROVIDER_REF = 'music:provider'


export interface MusicNowPlayingView extends MusicNowPlaying {
  playing: boolean
  sampledAt?: number
}

export interface MusicProgrammeView {
  entries: MusicProgrammeEntryDTO[]
  onDeck?: string
}


function readFailureText(view: ResourceReadView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}

function outcomeFailureText(view: ResourceOutcomeView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'aborted':
      return view.reason ?? ''
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}

async function readResource<T>(
  ref: string,
  name: string,
  query?: Record<string, unknown>,
): Promise<T> {
  const port = await musicPort()
  await port.ready()
  const answer = await port.read(ref, name, query)
  if (answer.kind === 'ok') return answer.value as T
  throw new Error(readFailureText(answer))
}


export const musicBriefQuery = createQuery<MusicRadioState>('music.brief', () =>
  readResource<MusicRadioState>(MUSIC_RADIO_REF, 'brief'),
)

export const musicNowPlayingQuery = createQuery<MusicNowPlayingView>('music.nowPlaying', async () => {
  const ticket = ++playbackReadTicket
  const fetched = { ...(await readResource<MusicNowPlayingView>(MUSIC_PLAYER_REF, 'nowPlaying')), sampledAt: Date.now() }
  const settled = reconcilePlayback(fetched, ticket, playbackIntent)
  playbackIntent = settled.intent
  if (settled.disagreed) setPlaybackNotice('disagreed')
  return settled.view
})

export const musicLyricsQuery = createQuery<MusicLyrics | null>('music.lyrics', () =>
  readResource<MusicLyrics | null>(MUSIC_PLAYER_REF, 'lyrics'),
)

export const musicProgrammeQuery = createQuery<MusicProgrammeView>('music.programme', () =>
  readResource<MusicProgrammeView>(MUSIC_RADIO_REF, 'programme'),
)

export const musicRuntimeQuery = createQuery<MusicRuntimeState>('music.state', () =>
  readResource<MusicRuntimeState>(MUSIC_PROVIDER_REF, 'state'),
)

export const musicHostLogQuery = createQuery<MusicHostLog>('music.hostLog', () =>
  readResource<MusicHostLog>(MUSIC_RADIO_REF, 'hostLog'),
)

const ALL_QUERIES: readonly Query<unknown>[] = [
  musicBriefQuery,
  musicNowPlayingQuery,
  musicLyricsQuery,
  musicProgrammeQuery,
  musicRuntimeQuery,
] as unknown as readonly Query<unknown>[]


export type MusicOpName =
  | 'open'
  | 'retune'
  | 'close'
  | 'request'
  | 'radioResume'
  | 'radioStop'
  | 'pause'
  | 'resume'
  | 'next'
  | 'prev'
  | 'seek'
  | 'volume'
  | 'like'
  | 'programmeAction'

export type MusicOpParams = Record<string, unknown>

interface MusicOpSpec {
  ref: string
  optimistic?: (params: MusicOpParams) => Rollback | void
  affects: readonly { invalidate(): void }[]
}

function patchNowPlaying(next: (prev: MusicNowPlayingView) => MusicNowPlayingView): Rollback {
  return musicNowPlayingQuery.patch((prev) => (prev ? next(prev) : prev))
}

function patchBrief(next: (prev: MusicRadioState) => MusicRadioState): Rollback {
  return musicBriefQuery.patch((prev) => (prev ? next(prev) : prev))
}

export function applyProgrammeAction(view: MusicProgrammeView, params: MusicOpParams): MusicProgrammeView {
  const action = params.action as { kind?: unknown; encryptedId?: unknown; toIndex?: unknown } | undefined
  if (!action || typeof action.encryptedId !== 'string') return view
  const from = view.entries.findIndex((e) => e.encryptedId === action.encryptedId)
  if (from < 0) return view
  const entries = [...view.entries]
  const [entry] = entries.splice(from, 1)
  if (action.kind === 'remove') return { ...view, entries }
  const to =
    action.kind === 'promote'
      ? 0
      : action.kind === 'move' && typeof action.toIndex === 'number' && Number.isFinite(action.toIndex)
        ? Math.max(0, Math.min(entries.length, Math.trunc(action.toIndex)))
        : undefined
  if (to === undefined) return view
  entries.splice(to, 0, entry)
  return { ...view, entries }
}

function numberParam(params: MusicOpParams, key: string): number | undefined {
  const value = params[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

const OPS: Readonly<Record<MusicOpName, MusicOpSpec>> = {
  open: { ref: MUSIC_RADIO_REF, affects: [musicBriefQuery, musicProgrammeQuery, musicNowPlayingQuery] },
  retune: { ref: MUSIC_RADIO_REF, affects: [musicBriefQuery, musicProgrammeQuery, musicNowPlayingQuery] },
  close: {
    ref: MUSIC_RADIO_REF,
    optimistic: () => patchBrief((prev) => ({ ...prev, active: false })),
    affects: [musicBriefQuery, musicProgrammeQuery, musicNowPlayingQuery],
  },
  request: { ref: MUSIC_RADIO_REF, affects: [musicProgrammeQuery, musicBriefQuery] },
  radioResume: { ref: MUSIC_RADIO_REF, affects: [musicBriefQuery, musicNowPlayingQuery, musicLyricsQuery] },
  radioStop: {
    ref: MUSIC_RADIO_REF,
    optimistic: () => patchBrief((prev) => ({ ...prev, active: false })),
    affects: [musicBriefQuery, musicNowPlayingQuery, musicLyricsQuery],
  },

  pause: {
    ref: MUSIC_PLAYER_REF,
    optimistic: () => patchNowPlaying((prev) => withPlaying(prev, false)),
    affects: [musicNowPlayingQuery],
  },
  resume: {
    ref: MUSIC_PLAYER_REF,
    optimistic: () => patchNowPlaying((prev) => withPlaying(prev, true)),
    affects: [musicNowPlayingQuery],
  },
  next: { ref: MUSIC_PLAYER_REF, affects: [musicNowPlayingQuery, musicLyricsQuery, musicBriefQuery, musicProgrammeQuery] },
  prev: { ref: MUSIC_PLAYER_REF, affects: [musicNowPlayingQuery, musicLyricsQuery] },
  seek: {
    ref: MUSIC_PLAYER_REF,
    optimistic: (params) => {
      const position = numberParam(params, 'position')
      if (position === undefined) return undefined
      return patchNowPlaying((prev) => ({ ...prev, position, sampledAt: Date.now() }))
    },
    affects: [musicNowPlayingQuery],
  },
  volume: {
    ref: MUSIC_PLAYER_REF,
    optimistic: (params) => {
      const level = numberParam(params, 'level')
      if (level === undefined) return undefined
      return patchBrief((prev) => ({ ...prev, volume: level }))
    },
    affects: [musicBriefQuery],
  },
  like: { ref: MUSIC_PLAYER_REF, affects: [] },

  programmeAction: {
    ref: MUSIC_RADIO_REF,
    optimistic: (params) =>
      musicProgrammeQuery.patch((prev) => (prev ? applyProgrammeAction(prev, params) : prev)),
    affects: [musicProgrammeQuery, musicBriefQuery],
  },
}

async function sendMusicOp(ref: string, op: string, params: MusicOpParams): Promise<void> {
  const port = await musicPort()
  const outcome = await port.do(ref, op, params)
  if (outcome.kind === 'ok') return
  throw new Error(outcomeFailureText(outcome))
}

function runMusicOp(op: MusicOpName, params: MusicOpParams): Promise<void> {
  return sendMusicOp(OPS[op].ref, op, params)
}

function createMusicOp(op: MusicOpName): Mutation<MusicOpParams, void> {
  const spec = OPS[op]
  return createMutation<MusicOpParams, void>(`music.${op}`, {
    run: (params) => runMusicOp(op, params),
    optimistic: (params) => spec.optimistic?.(params),
    settle: () => {
      for (const query of spec.affects) query.invalidate()
    },
  })
}

const OP_NAMES = Object.keys(OPS) as MusicOpName[]

export const musicOps = Object.fromEntries(
  OP_NAMES.map((op) => [op, createMusicOp(op)]),
) as Readonly<Record<MusicOpName, Mutation<MusicOpParams, void>>>


let playbackIntent: PlaybackIntent | null = null
let playbackReadTicket = 0
let playbackSending = false
let playbackPlayerPlaying: boolean | undefined

export const musicPlaybackOp = createMutation<{ playing: boolean }, true>('music.playback', {
  run: async ({ playing }) => {
    await sendMusicOp(MUSIC_PLAYER_REF, playing ? 'resume' : 'pause', {})
    return true
  },
})

export type MusicPlaybackNotice = 'disagreed'
let playbackNotice: MusicPlaybackNotice | undefined
const playbackNoticeListeners = new Set<() => void>()
function setPlaybackNotice(next: MusicPlaybackNotice | undefined): void {
  if (playbackNotice === next) return
  playbackNotice = next
  for (const listener of playbackNoticeListeners) listener()
}
export function useMusicPlaybackNotice(): MusicPlaybackNotice | undefined {
  return useSyncExternalStore(
    (listener) => {
      playbackNoticeListeners.add(listener)
      return () => playbackNoticeListeners.delete(listener)
    },
    () => playbackNotice,
  )
}

export function setMusicPlaying(playing: boolean): void {
  const shown = musicNowPlayingQuery.get().data
  if (!shown?.title) return
  setPlaybackNotice(undefined)
  if (!playbackIntent) {
    playbackPlayerPlaying = shown.playing
    if (shown.playing === playing) return
  }
  playbackIntent = { playing }
  musicNowPlayingQuery.patch((prev) => (prev ? withPlaying(prev, playing) : prev))
  void pumpPlayback()
}

async function pumpPlayback(): Promise<void> {
  if (playbackSending) return
  playbackSending = true
  try {
    while (playbackIntent && playbackIntent.playing !== playbackPlayerPlaying) {
      const target = playbackIntent.playing
      const done = await musicPlaybackOp.run({ playing: target })
      if (!done) {
        playbackIntent = null
        const last = playbackPlayerPlaying
        musicNowPlayingQuery.patch((prev) => (prev && last !== undefined ? withPlaying(prev, last) : prev))
        break
      }
      playbackPlayerPlaying = target
    }
    if (playbackIntent) playbackIntent = { ...playbackIntent, ackTicket: playbackReadTicket }
  } finally {
    playbackSending = false
  }
  musicNowPlayingQuery.invalidate()
}


export const musicTellOp = createMutation<{ text: string }, true>('music.tell', {
  run: async ({ text }) => {
    await sendMusicOp(MUSIC_RADIO_REF, 'tell', { text })
    return true
  },
})


export const musicSearchOp = createMutation<{ query: string }, MusicSearchRecordDTO[]>('music.search', {
  run: async ({ query }) => {
    const answer = await readResource<{ records?: MusicSearchRecordDTO[] }>(MUSIC_PROVIDER_REF, 'search', { query })
    return answer.records ?? []
  },
})

export interface MusicPickInput {
  song: string
  radioOn: boolean
}

export const musicPickOp = createMutation<MusicPickInput & { intent: string }, void>('music.pick', {
  key: ({ song }) => song,
  run: ({ song, radioOn, intent }) =>
    radioOn ? sendMusicOp(MUSIC_RADIO_REF, 'request', { song }) : sendMusicOp(MUSIC_RADIO_REF, 'open', { intent }),
  settle: () => {
    for (const query of OPS.request.affects) query.invalidate()
    for (const query of OPS.open.affects) query.invalidate()
  },
})

export function refreshMusicSource(): void {
  for (const query of ALL_QUERIES) query.invalidate()
}


export type MusicSetupAction =
  | 'check-env'
  | 'install-tool'
  | 'set-credentials'
  | 'set-player'
  | 'login-start'
  | 'login-cancel'
  | 'login-check'
  | 'logout'

function setupCell(action: MusicSetupAction, tool?: string): string {
  return tool ? `${action}:${tool}` : action
}

const setupMutations = new Map<string, Mutation<MusicOpParams, void>>()

export function musicSetupOp(action: MusicSetupAction, tool?: string): Mutation<MusicOpParams, void> {
  const cell = setupCell(action, tool)
  const existing = setupMutations.get(cell)
  if (existing) return existing
  const created = createMutation<MusicOpParams, void>(`music.setup.${cell}`, {
    run: (params) =>
      sendMusicOp(MUSIC_PROVIDER_REF, 'setup', { action, ...(tool ? { tool } : {}), ...params }),
    optimistic: () => {
      if (action === 'install-tool' && tool) clearInstallOutput(tool)
    },
    settle: () => musicRuntimeQuery.invalidate(),
  })
  setupMutations.set(cell, created)
  return created
}


const EVENT_INVALIDATES: Readonly<Record<string, readonly { invalidate(): void }[]>> = {
  nowPlayingChanged: [musicNowPlayingQuery, musicLyricsQuery, musicBriefQuery],
  lyricsChanged: [musicLyricsQuery],
  radioOpened: [musicBriefQuery, musicProgrammeQuery, musicNowPlayingQuery, musicHostLogQuery],
  radioClosed: [musicBriefQuery, musicProgrammeQuery, musicNowPlayingQuery, musicHostLogQuery],
  providerChanged: [
    musicRuntimeQuery,
    musicBriefQuery,
    musicProgrammeQuery,
    musicNowPlayingQuery,
    musicLyricsQuery,
  ],
  setupChanged: [musicRuntimeQuery],
  hostActivity: [musicBriefQuery],
  hostLogChanged: [musicHostLogQuery],
  hostReplied: [],
}

function hostStateOf(payload: unknown): MusicHostState | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { working, doing } = payload as { working?: unknown; doing?: unknown }
  if (typeof working !== 'boolean') return undefined
  if (doing === undefined) return { working }
  const d = doing as { kind?: unknown; label?: unknown } | null
  if (typeof d?.kind !== 'string' || typeof d.label !== 'string') return { working }
  return { working, doing: { kind: d.kind as MusicHostDoingKind, label: d.label } }
}

function onMusicFact(fact: MusicResourceEvent): void {
  if (fact.event === 'hostReplied') {
    noteHostReplied()
    musicHostLogQuery.invalidate()
    return
  }
  if (fact.event === 'hostActivity') {
    const host = hostStateOf(fact.payload)
    if (host) patchBrief((prev) => ({ ...prev, host, djWorking: host.working }))
  }
  if (fact.event === 'setupOutput') {
    const payload = fact.payload as { tool?: unknown; chunk?: unknown } | undefined
    if (typeof payload?.tool === 'string' && typeof payload.chunk === 'string') {
      appendInstallOutput(payload.tool, payload.chunk)
    }
    return
  }
  for (const query of EVENT_INVALIDATES[fact.event] ?? []) query.invalidate()
}


let openCount = 0
let unsubscribe: (() => void) | undefined

export async function openMusicSource(): Promise<void> {
  openCount += 1
  if (openCount > 1) return
  const port = await musicPort()
  await port.ready()
  if (openCount === 0) return
  unsubscribe?.()
  unsubscribe = port.onResourceEvent(MUSIC_SCHEME_PREFIX, onMusicFact)
  await Promise.all(ALL_QUERIES.map((query) => (query.get().data === undefined ? query.ensure() : query.refetch())))
}

export function closeMusicSource(): void {
  if (openCount > 0) openCount -= 1
  if (openCount > 0) return
  unsubscribe?.()
  unsubscribe = undefined
}

export function resetMusicSource(): void {
  openCount = 0
  unsubscribe?.()
  unsubscribe = undefined
  for (const query of ALL_QUERIES) query.reset()
  for (const op of OP_NAMES) musicOps[op].reset()
  for (const mutation of setupMutations.values()) mutation.reset()
  musicTellOp.reset()
  musicHostLogQuery.reset()
  musicPlaybackOp.reset()
  playbackIntent = null
  playbackSending = false
  playbackPlayerPlaying = undefined
  setPlaybackNotice(undefined)
  musicSearchOp.reset()
  musicPickOp.reset()
  resetInstallLog()
  resetHostReply()
}

export function useMusicLive(): void {
  useEffect(() => {
    void openMusicSource()
    return () => closeMusicSource()
  }, [])
}

export function useMusicHostLog(hostSessionId: string | undefined): void {
  useEffect(() => {
    void (musicHostLogQuery.get().data === undefined ? musicHostLogQuery.ensure() : musicHostLogQuery.refetch())
  }, [])
  const seen = useRef(hostSessionId)
  useEffect(() => {
    if (seen.current === hostSessionId) return
    seen.current = hostSessionId
    musicHostLogQuery.invalidate()
  }, [hostSessionId])
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetMusicSource)
}
