import { ShieldCheck, ShieldOff } from '../../components/icons'
import { useAsyncPending } from '../../data/kernel'
import { permissionModeBackend, type PermissionModeSlot } from '../../data/permission-mode'
import { useT } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { Tooltip } from '../../ui/Tooltip'
import { announce } from '../../ui/a11y/live-region'
import s from './PermissionPill.module.css'

export function PermissionPill({ sessionId }: { sessionId: string }) {
  const slot = permissionModeBackend().mode
  return slot ? <PermissionPillBody slot={slot} sessionId={sessionId} /> : null
}

function PermissionPillBody({ slot, sessionId }: { slot: PermissionModeSlot; sessionId: string }) {
  const t = useT()
  const mode = slot.useMode(sessionId)
  const pending = useAsyncPending(slot.set, sessionId)
  if (!mode) return null

  const state = t(mode.direct ? 'composer.permissionDirect' : 'composer.permissionAsk')
  const tip = mode.followsProject ? t('composer.permissionFollowsProject') : t('composer.permissionName')
  const Icon = mode.direct ? ShieldOff : ShieldCheck

  const toggle = () => {
    if (mode.followsProject || pending) return
    const direct = !mode.direct
    void slot.set.run({ sessionId, direct })
    announce(t('composer.permission', { state: t(direct ? 'composer.permissionDirect' : 'composer.permissionAsk') }))
  }

  return (
    <Tooltip content={tip}>
      
      <ButtonBase
        className={s.permissionPill}
        aria-label={t('composer.permission', { state })}
        aria-busy={pending}
        aria-disabled={mode.followsProject || undefined}
        data-permission-mode={mode.direct ? 'direct' : 'ask'}
        data-follows-project={mode.followsProject ? 'true' : undefined}
        data-testid="permission-pill"
        onClick={toggle}
      >
        <Icon className={s.permissionPillIcon} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.permissionPillLabel}>{state}</span>
      </ButtonBase>
    </Tooltip>
  )
}
