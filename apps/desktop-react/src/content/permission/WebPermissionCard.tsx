import { memo, useCallback, useRef } from 'react'
import { Button } from '../../ui/Button'
import { Tooltip } from '../../ui/Tooltip'
import { FocusScope } from '../../focus/FocusScope'
import { useT } from '../../i18n'
import type { WebPermissionAsk } from '../../data/browser-notices'
import { webPermissionLabel } from './web-permission-label'
import s from './PermissionCard.module.css'

export const WebPermissionCard = memo(function WebPermissionCard({
  ask,
  onRespond,
}: {
  ask: WebPermissionAsk
  onRespond: (requestId: string, allow: boolean) => void
}) {
  const t = useT()
  const firstKeyRef = useRef<HTMLButtonElement | null>(null)
  const allow = useCallback(() => onRespond(ask.requestId, true), [ask.requestId, onRespond])
  const refuse = useCallback(() => onRespond(ask.requestId, false), [ask.requestId, onRespond])

  const capability = webPermissionLabel(t, ask.permission)
  const title = ask.origin
    ? t('browser.perm.title', { origin: ask.origin, capability })
    : t('browser.perm.titleAnonymous', { capability })

  return (
    <FocusScope
      scope="permission"
      owner={`web:${ask.requestId}`}
      restingTarget={() => firstKeyRef.current}
    >
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={s.permCard}
          role="group"
          aria-label={t('permission.waiting', { title })}
          data-web-permission={ask.requestId}
          data-testid="browser-permission-card"
        >
          
          <Tooltip content={title}>
            <div className={s.title}>{title}</div>
          </Tooltip>
          <div className={s.line}>
            <span className={s.effect}>{capability}</span>
            
            {ask.origin ? <span className={s.resource}>{ask.origin}</span> : null}
          </div>
          <div className={s.actions}>
            <Button ref={firstKeyRef} variant="primary" onClick={allow} data-testid="browser-permission-allow">
              {t('permission.allowOnce')}
            </Button>
            <Button variant="danger" onClick={refuse} data-testid="browser-permission-reject">
              {t('permission.reject')}
            </Button>
          </div>
        </div>
      )}
    </FocusScope>
  )
})
