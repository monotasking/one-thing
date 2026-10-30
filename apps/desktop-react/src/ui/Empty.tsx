import type { HTMLAttributes } from 'react'
import s from './Empty.module.css'

export type EmptyVariant = 'default' | 'outline' | 'muted'
export type EmptyMediaVariant = 'default' | 'icon'

type DivProps = HTMLAttributes<HTMLDivElement>

const join = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ')

export function Empty({ variant = 'default', className, ...rest }: DivProps & { variant?: EmptyVariant }) {
  return <div {...rest} data-variant={variant} className={join(s.empty, className)} />
}

export function EmptyHeader({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.header, className)} />
}

export function EmptyMedia({ variant = 'default', className, ...rest }: DivProps & { variant?: EmptyMediaVariant }) {
  return <div {...rest} data-variant={variant} className={join(s.media, className)} />
}

export function EmptyTitle({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.title, className)} />
}

export function EmptyDescription({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.description, className)} />
}

export function EmptyContent({ className, ...rest }: DivProps) {
  return <div {...rest} className={join(s.content, className)} />
}
