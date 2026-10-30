import { createContext, useContext, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes } from 'react'
import { useRoving } from './a11y/roving'
import { ButtonBase } from './ButtonBase'
import type { ToggleSize, ToggleVariant } from './Toggle'
import toggle from './Toggle.module.css'
import s from './ToggleGroup.module.css'

type Orientation = 'horizontal' | 'vertical'

interface GroupState {
  single: boolean
  isOn: (value: string) => boolean
  flip: (value: string) => void
  variant?: ToggleVariant
  size?: ToggleSize
  spacing: number
  disabled: boolean
}

const Group = createContext<GroupState | null>(null)

interface CommonProps extends Omit<HTMLAttributes<HTMLDivElement>, 'defaultValue' | 'onChange'> {
  variant?: ToggleVariant
  size?: ToggleSize
  spacing?: number
  orientation?: Orientation
  disabled?: boolean
}

export interface ToggleGroupSingleProps extends CommonProps {
  type: 'single'
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}

export interface ToggleGroupMultipleProps extends CommonProps {
  type: 'multiple'
  value?: string[]
  defaultValue?: string[]
  onValueChange?: (value: string[]) => void
}

export type ToggleGroupProps = ToggleGroupSingleProps | ToggleGroupMultipleProps

const listOf = (value: string | string[] | undefined): string[] =>
  value === undefined || value === '' ? [] : Array.isArray(value) ? value : [value]

export function ToggleGroup(props: ToggleGroupProps) {
  const {
    type: _type,
    value: _value,
    defaultValue,
    onValueChange: _onValueChange,
    variant,
    size,
    spacing = 2,
    orientation = 'horizontal',
    disabled = false,
    className,
    style,
    children,
    ...rest
  } = props
  const ref = useRef<HTMLDivElement>(null)
  const [own, setOwn] = useState(() => listOf(defaultValue))
  const current = props.value !== undefined ? listOf(props.value) : own
  useRoving(ref, { axis: orientation })

  const commit = (next: string[]) => {
    if (props.value === undefined) setOwn(next)
    if (props.type === 'single') props.onValueChange?.(next[0] ?? '')
    else props.onValueChange?.(next)
  }

  const state: GroupState = {
    single: props.type === 'single',
    isOn: (value) => current.includes(value),
    flip: (value) => {
      const on = current.includes(value)
      if (props.type === 'single') commit(on ? [] : [value])
      else commit(on ? current.filter((v) => v !== value) : [...current, value])
    },
    variant,
    size,
    spacing,
    disabled,
  }

  return (
    <div
      {...rest}
      ref={ref}
      role="group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      data-orientation={orientation}
      style={{ ...style, '--toggle-group-gap': spacing } as CSSProperties}
      className={className ? `${s.group} ${className}` : s.group}
    >
      <Group.Provider value={state}>{children}</Group.Provider>
    </div>
  )
}

export interface ToggleGroupItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value'> {
  value: string
  variant?: ToggleVariant
  size?: ToggleSize
}

export function ToggleGroupItem({
  value,
  variant = 'default',
  size = 'md',
  disabled,
  className,
  onClick,
  ...rest
}: ToggleGroupItemProps) {
  const group = useContext(Group)
  if (!group) throw new Error('ToggleGroupItem must be inside a ToggleGroup')
  const on = group.isOn(value)
  const off = disabled || group.disabled
  return (
    <ButtonBase
      {...rest}
      role={group.single ? 'radio' : undefined}
      aria-checked={group.single ? on : undefined}
      aria-pressed={group.single ? undefined : on}
      data-state={on ? 'on' : 'off'}
      data-variant={group.variant ?? variant}
      data-size={group.size ?? size}
      data-spacing={group.spacing}
      data-roving-item={off ? undefined : ''}
      disabled={off}
      className={[toggle.toggle, s.item, className].filter(Boolean).join(' ')}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) group.flip(value)
      }}
    />
  )
}
