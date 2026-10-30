import { createContext, useContext } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { ButtonBase } from './ButtonBase'
import s from './Item.module.css'

export type ItemVariant = 'default' | 'outline' | 'muted'
export type ItemSize = 'md' | 'sm' | 'xs'
export type ItemMediaVariant = 'default' | 'icon' | 'image'

const InGroup = createContext(false)

const join = (...names: (string | undefined | false)[]) => names.filter(Boolean).join(' ')

export function ItemGroup({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <InGroup.Provider value={true}>
      <div {...rest} role="list" className={join(s.group, className)}>
        {children}
      </div>
    </InGroup.Provider>
  )
}

export function ItemSeparator({ className }: { className?: string }) {
  return <div aria-hidden="true" className={join(s.separator, className)} />
}

export interface ItemProps extends Omit<HTMLAttributes<HTMLElement>, 'onClick'> {
  variant?: ItemVariant
  size?: ItemSize
  onClick?: () => void
  children: ReactNode
}

export function Item({ variant = 'default', size = 'md', onClick, className, children, ...rest }: ItemProps) {
  const inGroup = useContext(InGroup)
  const look = { 'data-variant': variant, 'data-size': size, className: join(s.item, className) }
  if (onClick) {
    const button = (
      <ButtonBase {...rest} {...look} data-pressable="" onClick={onClick}>
        {children}
      </ButtonBase>
    )
    return inGroup ? <div role="listitem">{button}</div> : button
  }
  return (
    <div {...rest} {...look} role={inGroup ? 'listitem' : undefined}>
      {children}
    </div>
  )
}

export function ItemMedia({
  variant = 'default',
  className,
  children,
}: {
  variant?: ItemMediaVariant
  className?: string
  children: ReactNode
}) {
  return (
    <span data-variant={variant} className={join(s.media, className)}>
      {children}
    </span>
  )
}

export function ItemContent({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={join(s.content, className)}>{children}</span>
}

export function ItemTitle({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={join(s.title, className)}>{children}</span>
}

export function ItemDescription({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={join(s.description, className)}>{children}</span>
}

export function ItemActions({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={join(s.actions, className)}>{children}</span>
}

export function ItemHeader({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={join(s.header, className)}>{children}</span>
}

export function ItemFooter({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={join(s.footer, className)}>{children}</span>
}
