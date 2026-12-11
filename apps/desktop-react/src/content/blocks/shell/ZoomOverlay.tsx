import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { FocusScope } from '../../../focus/FocusScope'
import { useT } from '../../../i18n'
import { SvgCanvas } from './SvgCanvas'
import type { ZoomContent } from './actions'
import s from './ZoomOverlay.module.css'

export function ZoomOverlay({ content, onClose }: { content: ZoomContent; onClose: () => void }) {
  const canvas = useRef<HTMLDivElement | null>(null)
  const t = useT()

  return createPortal(
    /* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
     * 与 Dialog 同一条:遮罩点击是鼠标的顺手路,不是唯一出口(Esc 已经能关)。
     * 刻意不给 role="button" —— 遮罩不是按钮,报成按钮会让读屏念出不存在的控件。 */
    <div
      className={s.scrim}
      data-testid="block-zoom-scrim"
      data-overlay-scrim=""
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <FocusScope
        scope="zoom"
        rootRef={canvas}
        activateOnMount
        onEscape={() => (onClose(), true)}
      >
        {({ scopeProps }) => (
          <div
            {...scopeProps}
            data-focus-ring="none"
            className={'svg' in content ? s.canvas : `${s.canvas} ${s.canvasBare}`}
            role="dialog"
            aria-modal="true"
            aria-label={t('block.zoom.label')}
          >
            {'svg' in content ? (
              <SvgCanvas svg={content.svg} className={s.figure} />
            ) : (
              <img className={s.image} src={content.image.src} alt={content.image.alt} />
            )}
          </div>
        )}
      </FocusScope>
    </div>,
    document.body,
  )
}
