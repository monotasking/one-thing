import type { HTMLAttributes, ReactNode } from 'react'
import { HelpTip } from './HelpTip'
import s from './RowGroup.module.css'

export function RowGroup({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={[s.group, className].filter(Boolean).join(' ')}>
      {children}
    </div>
  )
}

export interface RowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  label: ReactNode
  help?: string
  note?: ReactNode
  noteTone?: 'danger'
  dense?: boolean
  wrap?: boolean
  children?: ReactNode
}

export function Row({ label, help, note, noteTone, dense, wrap, className, children, ...rest }: RowProps) {
  return (
    <div
      {...rest}
      className={[s.row, className].filter(Boolean).join(' ')}
      data-dense={dense ? '' : undefined}
      data-wrap={wrap ? '' : undefined}
    >
      <div className={s.line}>
        <div className={s.label}>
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
