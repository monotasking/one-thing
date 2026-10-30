import { createContext, useContext, useId, useState } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { ChevronDown, ChevronUp } from '../components/icons'
import { ButtonBase } from './ButtonBase'
import s from './Accordion.module.css'

interface AccordionState {
  isOpen: (value: string) => boolean
  toggle: (value: string) => void
}

interface ItemState {
  value: string
  open: boolean
  disabled: boolean
  triggerId: string
  contentId: string
}

const Root = createContext<AccordionState | null>(null)
const Item = createContext<ItemState | null>(null)

interface CommonProps extends Omit<HTMLAttributes<HTMLDivElement>, 'defaultValue' | 'onChange'> {
  children?: ReactNode
}

export interface AccordionSingleProps extends CommonProps {
  type: 'single'
  collapsible?: boolean
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}

export interface AccordionMultipleProps extends CommonProps {
  type: 'multiple'
  value?: string[]
  defaultValue?: string[]
  onValueChange?: (value: string[]) => void
}

export type AccordionProps = AccordionSingleProps | AccordionMultipleProps

const listOf = (value: string | string[] | undefined): string[] =>
  value === undefined || value === '' ? [] : Array.isArray(value) ? value : [value]

export function Accordion(props: AccordionProps) {
  const { type: _type, value: _value, defaultValue, onValueChange: _onValueChange, className, children, ...rest } =
    props
  const restProps = { ...rest } as Record<string, unknown>
  delete restProps.collapsible
  const [own, setOwn] = useState(() => listOf(defaultValue))
  const current = props.value !== undefined ? listOf(props.value) : own

  const commit = (next: string[]) => {
    if (props.value === undefined) setOwn(next)
    if (props.type === 'single') props.onValueChange?.(next[0] ?? '')
    else props.onValueChange?.(next)
  }

  const state: AccordionState = {
    isOpen: (value) => current.includes(value),
    toggle: (value) => {
      const open = current.includes(value)
      if (props.type === 'single') {
        if (open && !props.collapsible) return
        commit(open ? [] : [value])
      } else {
        commit(open ? current.filter((v) => v !== value) : [...current, value])
      }
    },
  }

  return (
    <div {...restProps} className={className ? `${s.accordion} ${className}` : s.accordion}>
      <Root.Provider value={state}>{children}</Root.Provider>
    </div>
  )
}

export function AccordionItem({
  value,
  disabled = false,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { value: string; disabled?: boolean }) {
  const root = useContext(Root)
  if (!root) throw new Error('AccordionItem must be inside an Accordion')
  const base = useId()
  const open = root.isOpen(value)
  const item: ItemState = { value, open, disabled, triggerId: `${base}trigger`, contentId: `${base}content` }
  return (
    <div
      {...rest}
      data-state={open ? 'open' : 'closed'}
      data-disabled={disabled ? '' : undefined}
      className={className ? `${s.item} ${className}` : s.item}
    >
      <Item.Provider value={item}>{children}</Item.Provider>
    </div>
  )
}

export function AccordionTrigger({
  className,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const root = useContext(Root)
  const item = useContext(Item)
  if (!root || !item) throw new Error('AccordionTrigger must be inside an AccordionItem')
  return (
    <h3 className={s.header}>
      <ButtonBase
        {...rest}
        id={item.triggerId}
        aria-controls={item.open ? item.contentId : undefined}
        aria-expanded={item.open}
        disabled={item.disabled}
        data-state={item.open ? 'open' : 'closed'}
        className={className ? `${s.trigger} ${className}` : s.trigger}
        onClick={() => root.toggle(item.value)}
      >
        {children}
        {item.open ? (
          <ChevronUp className={s.icon} aria-hidden="true" />
        ) : (
          <ChevronDown className={s.icon} aria-hidden="true" />
        )}
      </ButtonBase>
    </h3>
  )
}

export function AccordionContent({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const item = useContext(Item)
  if (!item) throw new Error('AccordionContent must be inside an AccordionItem')
  if (!item.open) return null
  return (
    <div
      {...rest}
      id={item.contentId}
      role="region"
      aria-labelledby={item.triggerId}
      data-state="open"
      className={s.content}
    >
      <div className={className ? `${s.inner} ${className}` : s.inner}>{children}</div>
    </div>
  )
}
