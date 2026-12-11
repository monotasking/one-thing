import type { MessageKey } from '../../i18n'

export interface MusicMood {
  id: string
  label: MessageKey
  intent: MessageKey
}

export const MUSIC_MOODS: readonly MusicMood[] = [
  { id: 'rain', label: 'music.mood.rain', intent: 'music.preset.rain' },
  { id: 'focus', label: 'music.mood.focus', intent: 'music.preset.focus' },
  { id: 'friday', label: 'music.mood.friday', intent: 'music.preset.friday' },
  { id: 'drive', label: 'music.mood.drive', intent: 'music.preset.drive' },
]
