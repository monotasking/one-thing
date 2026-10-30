import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { FocusScope } from '../focus/FocusScope'
import s from './AlertDialog.module.css'

export interface AlertDialogProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  media?: ReactNode
  size?: 'default' | 'sm'
  footer: ReactNode
  label?: string
  children?: ReactNode
}

export function AlertDialog({
  open,
  onClose,
  title,
  description,
  media,
  size = 'default',
  footer,
  label,
  children,
}: AlertDialogProps) {
  const panelRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const descriptionId = useId()

  if (!open) return null

  return createPortal(
    <div className={s.scrim} data-testid="alert-dialog-scrim" data-overlay-scrim="">
      <FocusScope
        scope="dialog"
        rootRef={panelRef}
        activateOnMount
        restingTarget={() => panelRef.current?.querySelector<HTMLElement>('[data-alert-dialog-footer] button') ?? null}
        onEscape={() => (onClose(), true)}
      >
        {({ scopeProps }) => (
          <div
            {...scopeProps}
            data-focus-ring="none"
            data-size={size}
            className={s.panel}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            aria-label={title ? undefined : label}
            aria-describedby={description ? descriptionId : undefined}
            tabIndex={-1}
          >
            <div className={s.header} data-media={media ? '' : undefined}>
              {media ? <div className={s.media}>{media}</div> : null}
              {title ? (
                <h2 className={s.title} id={titleId}>
                  {title}
                </h2>
              ) : null}
              {description ? (
                <p className={s.description} id={descriptionId}>
                  {description}
                </p>
              ) : null}
            </div>
            {children}
            <div className={s.footer} data-alert-dialog-footer="">
              {footer}
            </div>
          </div>
        )}
      </FocusScope>
    </div>,
    document.body,
  )
}
