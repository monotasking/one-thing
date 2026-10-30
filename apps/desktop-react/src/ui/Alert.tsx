import type { HTMLAttributes } from 'react'
import s from './Alert.module.css'

export type AlertVariant = 'default' | 'destructive'

type DivProps = HTMLAttributes<HTMLDivElement>

const join = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ')

export function Alert({ variant = 'default', className, ...rest }: DivProps & { variant?: AlertVariant }) {
  return <div role="alert" {...rest} data-variant={variant} className={join(s.alert, className)} />
}

export function AlertTitle({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.title, className)} />
}

export function AlertDescription({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.description, className)} />
}

export function AlertAction({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.action, className)} />
}
