import { useLayoutEffect, useRef } from 'react'
import { nativeCoverProps } from '../ui/native-cover'
import { focusTree } from '../focus/registry'
import { FocusScope } from '../focus/FocusScope'
import { useT } from '../i18n'
import { IconButton } from '../ui/IconButton'
import { contentKindOf, refId } from '../workbench/kinds'
import { useFullSlot } from '../workbench/full-slot'
import { renderRef } from '../workbench/render'
import { useWorkbenchStore } from '../workbench/store'
import { HostTitle } from './HostTitle'
import { resolveIcon, X } from './icons'
import s from './FullLayer.module.css'

export function FullLayer() {
  const t = useT()
  const full = useWorkbenchStore((st) => st.full)
  const exitFull = useWorkbenchStore((st) => st.exitFull)
  const setSlot = useFullSlot((st) => st.setSlot)

  const before = useRef(full)
  useLayoutEffect(() => {
    const prev = before.current
    before.current = full
    if (prev && !full) focusTree.activateScope('leaf', { owner: refId(prev.ref), reason: 'restore' })
  }, [full])

  if (!full) return null

  const kind = contentKindOf(full.ref.kind)
  const Icon = resolveIcon(kind?.icon(full.ref) ?? 'Square')
  const still = kind?.title(full.ref)

  return (
    <FocusScope
      scope="full-layer"
      owner={refId(full.ref)}
      activateOnMount
      commands={{ 'tab.close': exitFull }}
      onEscape={() => {
        exitFull()
        return true
      }}
    >
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          {...nativeCoverProps}
          className={s.full}
          data-testid="full-layer"
          role="region"
          aria-label={t('full.region')}
        >
          <div className={s.strip} data-testid="full-strip">
            <div className={s.lead} aria-hidden="true" />
            <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
            <HostTitle
              id={refId(full.ref)}
              fallback={still?.text ?? full.ref.key}
              className={s.title}
            />
            <IconButton icon={X} size="sm" onClick={exitFull} label={t('full.exit')} />
          </div>

          <div className={s.body} data-full-slot="" ref={setSlot}>
            {full.from === null && renderRef(full.ref, { visible: true, interactive: true })}
          </div>
        </div>
      )}
    </FocusScope>
  )
}
