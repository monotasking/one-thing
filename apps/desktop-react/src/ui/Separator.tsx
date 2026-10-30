import type { HTMLAttributes } from 'react'
import s from './Separator.module.css'

export type SeparatorOrientation = 'horizontal' | 'vertical'

export interface SeparatorProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: SeparatorOrientation
  decorative?: boolean
}

export function Separator({ orientation = 'horizontal', decorative = true, className, ...rest }: SeparatorProps) {
  return (
    <div
      {...rest}
      role={decorative ? 'none' : 'separator'}
      aria-orientation={!decorative && orientation === 'vertical' ? 'vertical' : undefined}
      data-orientation={orientation}
      className={className ? `${s.separator} ${className}` : s.separator}
    />
  )
}
