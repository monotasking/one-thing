import type { HTMLAttributes, ReactNode, Ref } from 'react'
import { ChevronDown } from '../../components/icons'
import { FoldBody, FoldFoot, FoldTrigger } from '../../ui/Fold'
import s from './Seam.module.css'


export type SeamState = 'running' | 'settled' | 'danger'

export interface SeamProps extends HTMLAttributes<HTMLDivElement> {
  'data-state': SeamState
  ref?: Ref<HTMLDivElement>
  children?: ReactNode
}

export function Seam({ className, children, ref, ...rest }: SeamProps) {
  return (
    <div
      ref={ref}
      className={className ? `${s.seam} ${className}` : s.seam}
      data-slot="seam"
      {...rest}
    >
      {children}
    </div>
  )
}

export function SeamLine() {
  return <span className={s.seamLine} />
}

export interface SeamLabelProps extends HTMLAttributes<HTMLElement> {
  as?: 'span' | 'div'
  fold?: boolean
}

export function SeamLabel({ as = 'span', fold = false, children, ...rest }: SeamLabelProps) {
  if (fold) {
    return (
      <FoldTrigger as={as} className={`${s.seamLabel} ${s.seamLabelFold}`} {...rest}>
        {children}
        <ChevronDown className={s.seamChevron} strokeWidth={1.9} aria-hidden="true" />
      </FoldTrigger>
    )
  }
  const Tag = as
  return (
    <Tag className={s.seamLabel} {...rest}>
      {children}
    </Tag>
  )
}

export function SeamCount({ children, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={s.seamCount} {...rest}>
      {children}
    </span>
  )
}

export function SeamSentence({ children, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={s.seamSentence} {...rest}>
      {children}
    </span>
  )
}

export interface SeamBodyProps extends HTMLAttributes<HTMLElement> {
  className?: string
}

export function SeamBody({ className, children, ...rest }: SeamBodyProps) {
  return (
    <FoldBody className={className ? `${s.seamBody} ${className}` : s.seamBody} {...rest}>
      {children}
    </FoldBody>
  )
}

export interface SeamFootProps extends HTMLAttributes<HTMLElement> {
  as?: 'span' | 'div'
}

export function SeamFoot({ as = 'span', children, ...rest }: SeamFootProps) {
  return (
    <FoldFoot as={as} className={s.seamFoot} {...rest}>
      <ChevronDown className={s.seamFootChevron} strokeWidth={1.9} aria-hidden="true" />
      {children}
    </FoldFoot>
  )
}
