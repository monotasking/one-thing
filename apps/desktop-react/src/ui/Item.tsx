import { createContext, useContext } from 'react'
import type { HTMLAttributes, ReactNode, Ref } from 'react'
import { ButtonBase } from './ButtonBase'
import s from './Item.module.css'
import { Separator } from './Separator'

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
  return <Separator orientation="horizontal" className={join(s.separator, className)} />
}

interface ItemBase extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  variant?: ItemVariant
  size?: ItemSize
  children: ReactNode
}

interface StaticItemProps extends ItemBase {
  onClick?: never
  label?: never
  buttonRef?: never
  buttonTestId?: never
}

interface PressableItemProps extends ItemBase {
  onClick: () => void
  label: string
  buttonRef?: Ref<HTMLButtonElement>
  buttonTestId?: string
}

export type ItemProps = StaticItemProps | PressableItemProps

export function Item(props: ItemProps) {
  const inGroup = useContext(InGroup)
  const { variant = 'default', size = 'md', onClick, label, buttonRef, buttonTestId, className, children, ...rest } =
    props as ItemBase & Partial<Omit<PressableItemProps, keyof ItemBase>>
  return (
    <div
      {...rest}
      role={inGroup ? 'listitem' : undefined}
      data-variant={variant}
      data-size={size}
      data-pressable={onClick ? '' : undefined}
      className={join(s.item, className)}
    >
      {onClick ? (
        <ButtonBase ref={buttonRef} className={s.cover} aria-label={label} data-testid={buttonTestId} onClick={onClick} />
      ) : null}
      {children}
    </div>
  )
}

type PartProps = HTMLAttributes<HTMLElement> & { children: ReactNode }

export function ItemMedia({ variant = 'default', className, ...rest }: PartProps & { variant?: ItemMediaVariant }) {
  return <div {...rest} data-variant={variant} className={join(s.media, className)} />
}

export function ItemContent({ className, ...rest }: PartProps) {
  return <div {...rest} className={join(s.content, className)} />
}

export function ItemTitle({ className, ...rest }: PartProps) {
  return <div {...rest} className={join(s.title, className)} />
}

export function ItemDescription({ className, ...rest }: PartProps) {
  return <p {...rest} className={join(s.description, className)} />
}

export function ItemActions({ className, ...rest }: PartProps) {
  return <div {...rest} className={join(s.actions, className)} />
}

export function ItemHeader({ className, ...rest }: PartProps) {
  return <div {...rest} className={join(s.header, className)} />
}

export function ItemFooter({ className, ...rest }: PartProps) {
  return <div {...rest} className={join(s.footer, className)} />
}
