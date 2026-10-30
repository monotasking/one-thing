import type { OptionHTMLAttributes, OptgroupHTMLAttributes, SelectHTMLAttributes } from 'react'
import { ChevronDown } from '../components/icons'
import s from './NativeSelect.module.css'

export interface NativeSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md'
}

export function NativeSelect({ size = 'md', className, ...rest }: NativeSelectProps) {
  return (
    <div className={className ? `${s.wrapper} ${className}` : s.wrapper} data-size={size}>
      <select {...rest} className={s.select} data-size={size} />
      <ChevronDown className={s.icon} aria-hidden="true" />
    </div>
  )
}

export function NativeSelectOption({ className, ...rest }: OptionHTMLAttributes<HTMLOptionElement>) {
  return <option {...rest} className={className ? `${s.option} ${className}` : s.option} />
}

export function NativeSelectOptGroup({ className, ...rest }: OptgroupHTMLAttributes<HTMLOptGroupElement>) {
  return <optgroup {...rest} className={className ? `${s.option} ${className}` : s.option} />
}
