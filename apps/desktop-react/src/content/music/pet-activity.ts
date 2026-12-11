import type { MusicRadioState, MusicRuntimeState } from '@shared/ipc/music'
import type { MusicNowPlayingView, MusicProgrammeView } from '../../data/music-source'
import type { PetActivity } from '../../pets/types'


export const MUSIC_DEFAULT_BPM = 90

export interface MusicPetInputs {
  runtime?: MusicRuntimeState
  brief?: MusicRadioState
  nowPlaying?: MusicNowPlayingView
  nowError?: string
  programme?: MusicProgrammeView
  awaitingHost?: boolean
}

export function stationRefilling(brief: MusicRadioState | undefined, programme: MusicProgrammeView | undefined): boolean {
  void programme
  return brief?.active === true && brief.djWorking === true
}

export function musicPetActivity({
  runtime,
  brief,
  nowPlaying,
  nowError,
  programme,
  awaitingHost,
}: MusicPetInputs): PetActivity {
  const playing = nowPlaying?.playing === true
  if (nowError || runtime?.lastError) return 'fault'
  if (awaitingHost) return 'busy'
  if (runtime !== undefined && runtime.setupStage !== 'ready') return 'off'
  if (brief !== undefined && !brief.active && !playing) return 'off'
  if (brief?.starting || stationRefilling(brief, programme)) return 'busy'
  if (playing) return { kind: 'rhythm', bpm: MUSIC_DEFAULT_BPM }
  if (nowPlaying?.status === 'paused') return 'still'
  return 'idle'
}
