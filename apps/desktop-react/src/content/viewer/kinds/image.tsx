import { useEffect, useRef, useState } from 'react'
import { useT } from '../../../i18n'
import { registerViewer, disposeRegistrations } from '../registry'
import type { ViewerBodyProps } from '../registry'
import { HonestState } from '../HonestState'
import { CodeCanvas } from './code'
import s from '../FileViewer.module.css'

export const VIEWER_ZOOM_MIN = 0.1
export const VIEWER_ZOOM_MAX = 8
const ZOOM_STEP = 1.1

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(VIEWER_ZOOM_MAX, Math.max(VIEWER_ZOOM_MIN, value))
}

export function ImageCanvas({
  src,
  name,
  mode,
  scale,
  onScale,
  onReveal,
}: {
  src: string
  name: string
  mode: 'fit' | 'actual'
  scale: number
  onScale: (next: number) => void
  onReveal?: () => void
}) {
  const t = useT()
  const areaRef = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => setFailed(false), [src])

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return
      event.preventDefault()
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
      onScale(clampZoom(scale * factor))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [scale, onScale])

  if (failed) {
    return (
      <HonestState name={name} title={t('viewer.imageFailed')} note={src} onReveal={onReveal} />
    )
  }

  return (
    <div className={s.imageArea} ref={areaRef} data-testid="viewer-image" data-zoom-mode={mode}>
      <img
        className={mode === 'fit' ? `${s.image} ${s.imageFit}` : s.image}
        src={src}
        alt={name}
        style={{ zoom: scale }}
        onError={() => setFailed(true)}
      />
    </div>
  )
}

function ImageBody({ file, view, onView, onReveal }: ViewerBodyProps) {
  if (file.kind !== 'image') return null
  if (view.showSource && file.svgSource !== undefined) {
    return <CodeCanvas source={file.svgSource} lang="html" wrap={view.wrap} />
  }
  return (
    <ImageCanvas
      src={file.src}
      name={file.name}
      mode={view.zoomMode}
      scale={view.scale}
      onScale={(scale) => onView({ scale })}
      onReveal={onReveal}
    />
  )
}

registerViewer({
  id: 'image',
  match: (file) => file.kind === 'image',
  Body: ImageBody,
  status: ({ file, view }) =>
    file.kind === 'image'
      ? [file.svgSource === undefined ? 'image' : 'svg', `${Math.round(view.scale * 100)}%`].join(
          ' · ',
        )
      : undefined,
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ viewers: ['image'] }))
}
