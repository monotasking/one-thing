import { useAsyncPending } from '../../data/kernel'
import { permissionModeBackend, type PermissionModeSlot } from '../../data/permission-mode'
import { useT } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { SwitchFace } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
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

  const toggle = () => {
    if (mode.followsProject || pending) return
    void slot.set.run({ sessionId, direct: !mode.direct })
  }

  return (
    <Tooltip content={t(mode.followsProject ? 'composer.permissionFollowsProject' : 'composer.permissionYoloTip')}>
      <ButtonBase
        className={s.permissionPill}
        role="switch"
        aria-checked={mode.direct}
        aria-busy={pending}
        aria-disabled={mode.followsProject || undefined}
        data-permission-mode={mode.direct ? 'direct' : 'ask'}
        data-follows-project={mode.followsProject ? 'true' : undefined}
        data-testid="permission-pill"
        onClick={toggle}
      >
        {t('composer.permissionYolo')}
        <SwitchFace checked={mode.direct} size="sm" />
      </ButtonBase>
    </Tooltip>
  )
}
