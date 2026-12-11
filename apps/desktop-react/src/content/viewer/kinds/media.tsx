import { useEffect, useState } from 'react'
import { useT } from '../../../i18n'
import { registerViewer, disposeRegistrations } from '../registry'
import type { ViewerBodyProps } from '../registry'
import { HonestState } from '../HonestState'
import s from '../FileViewer.module.css'

function MediaBody({ file, onReveal }: ViewerBodyProps) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const src = file.kind === 'media' ? file.src : ''
  useEffect(() => setFailed(false), [src])

  if (file.kind !== 'media') return null
  if (failed) {
    return (
      <HonestState
        name={file.name}
        title={t('viewer.mediaFailed')}
        note={file.src}
        onReveal={onReveal}
      />
    )
  }

  return (
    <div
      className={s.mediaArea}
      data-testid="viewer-media"
      data-media={file.audio ? 'audio' : 'video'}
    >
      {file.audio ? (
        /* eslint-disable-next-line jsx-a11y/media-has-caption --
         * 字幕轨是**用户磁盘上那个文件自己的事**:我们没有第二份 .vtt,也不该
         * 凭空造一条空轨去糊弄规则。同理下面那个 <video>。 */
        <audio
          className={`${s.media} ${s.mediaAudio}`}
          src={file.src}
          controls
          onError={() => setFailed(true)}
        />
      ) : (
        /* eslint-disable-next-line jsx-a11y/media-has-caption -- 同上 */
        <video
          className={s.media}
          src={file.src}
          controls
          onError={() => setFailed(true)}
        />
      )}
    </div>
  )
}

registerViewer({
  id: 'media',
  match: (file) => file.kind === 'media',
  Body: MediaBody,
  status: ({ file }) => (file.kind === 'media' ? (file.audio ? 'audio' : 'video') : undefined),
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ viewers: ['media'] }))
}
