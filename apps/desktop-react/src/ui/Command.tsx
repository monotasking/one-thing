import type { HTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from 'react'
import { Search } from '../components/icons'
import { ButtonBase } from './ButtonBase'
import type { ButtonBaseProps } from './ButtonBase'
import s from './Command.module.css'

const join = (...names: Array<string | undefined>) => names.filter(Boolean).join(' ')

export function Command({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={join(s.command, className)} />
}

export interface CommandInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  ref?: Ref<HTMLInputElement>
  value: string
  onValueChange: (value: string) => void
}

export function CommandInput({ value, onValueChange, className, ...rest }: CommandInputProps) {
  return (
    <div className={join(s.inputWrap, className)} data-focus-ring="text">
      <Search className={s.inputIcon} aria-hidden="true" />
      <input {...rest} className={s.input} value={value} onChange={(event) => onValueChange(event.target.value)} />
    </div>
  )
}

export function CommandList({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div role="listbox" {...rest} className={join(s.list, className)} />
}

export function CommandEmpty({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div role="presentation" {...rest} className={join(s.empty, className)} />
}

export function CommandGroup({
  heading,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { heading?: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={typeof heading === 'string' ? heading : undefined}
      {...rest}
      className={join(s.group, className)}
    >
      {heading ? (
        <div className={s.heading} aria-hidden="true">
          {heading}
        </div>
      ) : null}
      {children}
    </div>
  )
}

export function CommandItem({
  active = false,
  className,
  ...rest
}: ButtonBaseProps & { ref?: Ref<HTMLButtonElement>; active?: boolean }) {
  return (
    <ButtonBase
      role="option"
      aria-selected={active}
      tabIndex={-1}
      {...rest}
      data-selected={active ? '' : undefined}
      className={join(s.item, className)}
    />
  )
}

export function CommandSeparator({ className }: { className?: string }) {
  return <div role="separator" className={join(s.separator, className)} />
}

export function CommandShortcut({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span {...rest} className={join(s.shortcut, className)} />
}
