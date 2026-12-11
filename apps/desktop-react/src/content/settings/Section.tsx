import { useT } from '../../i18n'
import type { ReactNode } from 'react'
import type { MessageKey } from '../../i18n'
import { HelpTip } from '../../ui/HelpTip'
import s from './Settings.module.css'

export function Section(props: SectionProps) {
  const t = useT()
  const title = 'titleKey' in props ? t(props.titleKey) : props.title
  return (
    <section className={s.section}>
      {props.help ? (
        <div className={s.sectionHead}>
          <h3 className={s.sectionTitle}>{title}</h3>
          <HelpTip content={props.help} />
        </div>
      ) : (
        <h3 className={s.sectionTitle}>{title}</h3>
      )}
      {props.children}
    </section>
  )
}

type SectionProps = ({ titleKey: MessageKey } | { title: string }) & { help?: string; children: ReactNode }
