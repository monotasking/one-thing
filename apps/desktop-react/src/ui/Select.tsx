import { Fragment, useId, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { ChevronDown } from '../components/icons'
import type { LucideIcon } from '../components/icons'
import { Menu, MenuItem } from './Menu'
import s from './Select.module.css'

export interface SelectOption {
  value: string
  label: string
  description?: string
  icon?: LucideIcon
  disabled?: boolean
  previewFont?: string
  swatch?: string
}

export interface SelectGroup {
  label?: string
  options: SelectOption[]
}

export type SelectSize = 'xs' | 'sm' | 'md'

export interface SelectProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'value' | 'defaultValue' | 'children'> {
  options: SelectOption[] | SelectGroup[]
  value: string
  onChange: (value: string) => void
  size?: SelectSize
  variant?: 'field' | 'inline'
  placeholder?: string
  invalid?: boolean
  label?: string
  valueText?: ReactNode
}

const MIN_CONTENT_W = 144

const groupsOf = (options: SelectOption[] | SelectGroup[]): SelectGroup[] =>
  options.some((entry) => 'options' in entry) ? (options as SelectGroup[]) : [{ options: options as SelectOption[] }]

function OptionBody({ option }: { option: SelectOption }) {
  const Icon = option.icon
  return (
    <>
      {Icon ? <Icon className={s.icon} aria-hidden="true" /> : null}
      {option.swatch ? <span className={s.swatch} style={{ background: option.swatch }} aria-hidden="true" /> : null}
      {option.description ? (
        <span className={s.stack}>
          <span className={`${s.text} ${s.title}`}>{option.label}</span>
          <span className={`${s.text} ${s.description}`}>{option.description}</span>
        </span>
      ) : (
        <span className={s.text} style={option.previewFont ? { fontFamily: option.previewFont } : undefined}>
          {option.label}
        </span>
      )}
    </>
  )
}

export function Select({
  options,
  value,
  onChange,
  size = 'md',
  variant = 'field',
  disabled,
  placeholder,
  invalid,
  label,
  valueText,
  className,
  onKeyDown,
  ...rest
}: SelectProps) {
  const ref = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const labelId = useId()
  const [open, setOpen] = useState(false)
  const groups = groupsOf(options)
  const current = groups.flatMap((group) => group.options).find((option) => option.value === value)
  const anchorRect = () => ref.current?.getBoundingClientRect() ?? null
  const fallback = open ? anchorRect() : null
  const cls = [s.trigger, s[size], variant === 'inline' ? s.inline : '', disabled ? s.disabled : '', invalid ? s.invalid : '', className ?? '']
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <button
        aria-label={label}
        {...rest}
        ref={ref}
        type="button"
        className={cls}
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-invalid={invalid || undefined}
        data-size={size}
        data-placeholder={current ? undefined : ''}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (event.defaultPrevented) return
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className={s.value}>{valueText ?? (current ? <OptionBody option={current} /> : placeholder)}</span>
        <ChevronDown className={s.chevron} aria-hidden="true" />
      </button>

      {open && (
        <Menu
          x={fallback?.left ?? 0}
          y={fallback?.bottom ?? 0}
          anchor={anchorRect}
          owner={ref}
          onClose={() => setOpen(false)}
          label={label}
          role="listbox"
          id={listId}
          className={s.content}
          minWidth={`${Math.max(MIN_CONTENT_W, Math.round(fallback?.width ?? 0))}px`}
        >
          <div className={s.viewport} role="presentation">
            {groups.map((group, index) => (
              <Fragment key={group.label ?? index}>
                {index > 0 ? <div className={s.separator} aria-hidden="true" /> : null}
                <div
                  className={s.group}
                  role="group"
                  aria-labelledby={group.label ? `${labelId}-${index}` : undefined}
                >
                  {group.label ? (
                    <div id={`${labelId}-${index}`} className={s.label}>
                      {group.label}
                    </div>
                  ) : null}
                  {group.options.map((option) => (
                    <MenuItem
                      key={option.value}
                      checked={option.value === value}
                      disabled={option.disabled}
                      onClick={() => {
                        onChange(option.value)
                        setOpen(false)
                      }}
                    >
                      <OptionBody option={option} />
                    </MenuItem>
                  ))}
                </div>
              </Fragment>
            ))}
          </div>
        </Menu>
      )}
    </>
  )
}
