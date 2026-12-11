import { useT } from '../../i18n'
import type { MusicNowPlayingView } from '../../data/music-source'
import { musicOps } from '../../data/music-source'
import { AsyncButton } from '../../ui/AsyncButton'
import { Drawer } from '../../ui/Drawer'
import { ProgrammeSheet } from './ProgrammeSheet'

export function PlaylistDrawer({
  form,
  onClose,
  nowPlaying,
  position,
  radioOn = false,
  sideRoom,
}: {
  form: 'side' | 'sheet'
  onClose: () => void
  nowPlaying?: MusicNowPlayingView
  position?: number
  radioOn?: boolean
  sideRoom?: number
}) {
  const t = useT()

  return (
    <Drawer
      form={form}
      title={t('music.playlist')}
      onClose={onClose}
      testId="music-playlist"
      tools={
        radioOn && (
          <AsyncButton action={musicOps.radioStop} pendingLabel={t('common.working')} data-testid="music-radio-close" onClick={() => void musicOps.radioStop.run({})}>
            {t('music.deckClose')}
          </AsyncButton>
        )
      }
    >
      <ProgrammeSheet nowPlaying={nowPlaying} position={position} sideRoom={sideRoom} />
    </Drawer>
  )
}
