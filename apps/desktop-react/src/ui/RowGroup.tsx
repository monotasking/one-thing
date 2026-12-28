import type { HTMLAttributes, ReactNode } from 'react'
import type { LucideIcon } from '../components/icons'
import { HelpTip } from './HelpTip'
import s from './RowGroup.module.css'

export function RowGroup({ layout = 'list', className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { layout?: 'list' | 'form' }) {
  return (
    <div {...rest} data-layout={layout} className={[layout === 'form' ? s.form : s.list, className].filter(Boolean).join(' ')}>
      {children}
    </div>
  )
}

export interface RowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  label: ReactNode
  icon?: LucideIcon
  help?: string
  note?: ReactNode
  noteTone?: 'danger'
  dense?: boolean
  wrap?: boolean
  children?: ReactNode
}

export function Row({ label, icon: Icon, help, note, noteTone, dense, wrap, className, children, ...rest }: RowProps) {
  return (
    <div
      {...rest}
      className={[s.row, className].filter(Boolean).join(' ')}
      data-dense={dense ? '' : undefined}
      data-wrap={wrap ? '' : undefined}
    >
      <div className={s.line}>
        <div className={s.label}>
          {Icon ? <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" /> : null}
          <span className={s.text}>{label}</span>
          {help ? <HelpTip content={help} /> : null}
        </div>
        {children === undefined || children === null ? null : <div className={s.control}>{children}</div>}
      </div>
      {note ? (
        <div className={s.note} data-tone={noteTone} role={noteTone ? 'alert' : 'status'}>
          {note}
        </div>
      ) : null}
    </div>
  )
}

export function RowEmpty({ children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={s.empty}>
      {children}
    </div>
  )
}
