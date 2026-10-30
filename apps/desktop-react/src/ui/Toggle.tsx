import { useState } from 'react'
import type { ButtonHTMLAttributes } from 'react'
import { ButtonBase } from './ButtonBase'
import s from './Toggle.module.css'

export type ToggleVariant = 'default' | 'outline'
export type ToggleSize = 'sm' | 'md' | 'lg'

export interface ToggleProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  pressed?: boolean
  defaultPressed?: boolean
  onPressedChange?: (pressed: boolean) => void
  variant?: ToggleVariant
  size?: ToggleSize
}

export function Toggle({
  pressed,
  defaultPressed = false,
  onPressedChange,
  variant = 'default',
  size = 'md',
  className,
  onClick,
  ...rest
}: ToggleProps) {
  const [own, setOwn] = useState(defaultPressed)
  const on = pressed ?? own
  return (
    <ButtonBase
      {...rest}
      aria-pressed={on}
      data-state={on ? 'on' : 'off'}
      data-variant={variant}
      data-size={size}
      className={className ? `${s.toggle} ${className}` : s.toggle}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        if (pressed === undefined) setOwn(!on)
        onPressedChange?.(!on)
      }}
    />
  )
}
