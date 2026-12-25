import type { ReactNode } from 'react'
import { useT, type MessageKey } from '../../i18n'
import { HelpTip } from '../../ui/HelpTip'
import s from './SettingsLayout.module.css'

export function SettingsPage({ titleKey, actions, children }: { titleKey: MessageKey; actions?: ReactNode; children: ReactNode }) {
  const t = useT()
  return (
    <div className={s.column}>
      <div className={s.pageHead}>
        <h2 className={s.pageTitle}>{t(titleKey)}</h2>
        {actions ? <div className={s.actions}>{actions}</div> : null}
      </div>
      {children}
    </div>
  )
}

export function SettingsBlock({
  title,
  help,
  actions,
  children,
  testId,
}: {
  title?: string
  help?: string
  actions?: ReactNode
  children: ReactNode
  testId?: string
}) {
  return (
    <section aria-label={title} data-testid={testId}>
      {title ? (
        <div className={s.blockHead}>
          <h3 className={s.blockTitle}>{title}</h3>
          {help ? <HelpTip content={help} /> : null}
          {actions ? <div className={s.actions}>{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}
