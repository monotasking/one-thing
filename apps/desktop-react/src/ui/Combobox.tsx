import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { useOverlaySurface } from './overlay-layer'
import type { InputHTMLAttributes, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, X } from '../components/icons'
import { FocusScope } from '../focus/FocusScope'
import { useListSelection } from './a11y/list-selection'
import { ButtonBase } from './ButtonBase'
import { IconButton } from './IconButton'
import { useFloatDismiss, useFloatOwner, useFloatPosition } from './float'
import type { SelectGroup, SelectOption } from './Select'
import s from './Combobox.module.css'

interface ComboboxBaseProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'size' | 'multiple'> {
  options: SelectOption[] | SelectGroup[]
  emptyText: string
  placeholder?: string
  invalid?: boolean
  autoHighlight?: boolean
  label?: string
}

export interface ComboboxSingleProps extends ComboboxBaseProps {
  multiple?: false
  value: string
  onChange: (value: string) => void
  showTrigger?: boolean
  showClear?: boolean
  clearLabel?: string
}

export interface ComboboxMultipleProps extends ComboboxBaseProps {
  multiple: true
  value: string[]
  onChange: (value: string[]) => void
  showRemove?: boolean
  removeLabel?: (label: string) => string
}

export type ComboboxProps = ComboboxSingleProps | ComboboxMultipleProps

const groupsOf = (options: SelectOption[] | SelectGroup[]): SelectGroup[] =>
  options.some((entry) => 'options' in entry) ? (options as SelectGroup[]) : [{ options: options as SelectOption[] }]

const matches = (option: SelectOption, query: string) =>
  query === '' || option.label.toLowerCase().includes(query.toLowerCase())

export function Combobox(props: ComboboxProps) {
  const {
    options,
    emptyText,
    placeholder,
    invalid,
    autoHighlight = false,
    label,
    disabled,
    className,
    multiple: _multiple,
    value: _value,
    onChange: _onChange,
    ...rest
  } = props
  const inputProps = { ...rest } as Record<string, unknown>
  for (const key of ['showTrigger', 'showClear', 'clearLabel', 'showRemove', 'removeLabel']) delete inputProps[key]

  const anchorRef = useRef<HTMLElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const idBase = useId()
  const all = groupsOf(options)
  const flat = all.flatMap((group) => group.options)
  const chosen = props.multiple ? props.value : props.value === '' ? [] : [props.value]
  const selectedLabel = props.multiple ? '' : (flat.find((option) => option.value === props.value)?.label ?? '')

  const [open, setOpen] = useState(false)
  // 浮层层:列表画进叠在网页之上的透明视图,网页不用让位(`ui/overlay-layer.ts`)。只在开着时借。
  const overlay = useOverlaySurface({ follow: true, active: open })
  const [text, setText] = useState(selectedLabel)
  const [typed, setTyped] = useState(false)
  const [engaged, setEngaged] = useState(autoHighlight)

  useEffect(() => {
    if (!props.multiple && !open) setText(selectedLabel)
  }, [props.multiple, open, selectedLabel])

  const query = props.multiple || typed ? text : ''
  const groups = all
    .map((group) => ({ ...group, options: group.options.filter((option) => matches(option, query)) }))
    .filter((group) => group.options.length > 0)
  const pickable = groups.flatMap((group) => group.options).filter((option) => !option.disabled)
  const { active, select, handleKey, rowRef } = useListSelection({ count: pickable.length, loop: true, homeEnd: false })

  useEffect(() => {
    select(0)
  }, [query, open, select])

  const close = () => {
    setOpen(false)
    setTyped(false)
    setEngaged(autoHighlight)
  }

  const choose = (option: SelectOption) => {
    if (props.multiple) {
      const has = props.value.includes(option.value)
      props.onChange(has ? props.value.filter((v) => v !== option.value) : [...props.value, option.value])
      setText('')
      setTyped(false)
      return
    }
    props.onChange(option.value)
    setText(option.label)
    close()
  }

  const remove = (value: string) => {
    if (props.multiple) props.onChange(props.value.filter((v) => v !== value))
  }

  const clear = () => {
    if (!props.multiple) props.onChange('')
    setText('')
  }

  const anchorRect = () => anchorRef.current?.getBoundingClientRect() ?? null
  const pos = useFloatPosition(popupRef, { kind: 'rect', get: anchorRect, place: 'below-start' }, { active: open })
  useFloatDismiss(popupRef, close, open)
  useFloatOwner(popupRef, anchorRef)

  const activeOption = open && engaged ? pickable[active] : undefined
  const optionId = (option: SelectOption) => `${idBase}-${flat.indexOf(option)}`

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setEngaged(true)
        return
      }
      if (engaged) handleKey(event.key)
      setEngaged(true)
      return
    }
    if (event.key === 'Enter' && open && activeOption) {
      event.preventDefault()
      choose(activeOption)
      return
    }
    if (event.key === 'Backspace' && props.multiple && text === '' && props.value.length > 0) {
      props.onChange(props.value.slice(0, -1))
    }
  }

  const field = (
    <input
      {...inputProps}
      ref={inputRef}
      className={props.multiple ? s.chipsInput : s.input}
      value={text}
      placeholder={props.multiple && chosen.length > 0 ? undefined : placeholder}
      disabled={disabled}
      aria-label={label}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={activeOption ? optionId(activeOption) : undefined}
      aria-invalid={invalid || undefined}
      onChange={(event) => {
        setText(event.target.value)
        setTyped(true)
        if (autoHighlight) setEngaged(true)
        setOpen(true)
      }}
      onClick={() => setOpen(true)}
      onKeyDown={onKeyDown}
    />
  )

  const fieldClass = [
    props.multiple ? s.chips : s.group,
    invalid ? s.invalid : '',
    disabled ? s.disabled : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <FocusScope
      scope="combobox"
      rootRef={anchorRef}
      restingTarget={() => inputRef.current}
      onEscape={() => {
        if (!open) return false
        close()
        return true
      }}
    >
      {({ scopeProps, activate }) => (
        <div {...scopeProps} className={fieldClass} data-focus-ring="text">
          {props.multiple
            ? chosen.map((value) => {
                const option = flat.find((one) => one.value === value)
                if (!option) return null
                return (
                  <span key={value} className={s.chip} data-removable={props.showRemove !== false ? '' : undefined}>
                    {option.label}
                    {props.showRemove !== false ? (
                      <IconButton
                        icon={X}
                        size="xs"
                        label={props.removeLabel?.(option.label) ?? option.label}
                        className={s.chipRemove}
                        disabled={disabled}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => remove(value)}
                      />
                    ) : null}
                  </span>
                )
              })
            : null}
          {field}
          {!props.multiple && props.showClear && props.value !== '' ? (
            <IconButton
              icon={X}
              size="xs"
              label={props.clearLabel ?? ''}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={clear}
            />
          ) : null}
          {!props.multiple && props.showTrigger !== false && !(props.showClear && props.value !== '') ? (
            <ButtonBase
              className={s.trigger}
              tabIndex={-1}
              aria-hidden="true"
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setOpen((was) => !was)
                activate('pointer')
              }}
            >
              <ChevronDown />
            </ButtonBase>
          ) : null}
          {open
            ? createPortal(
                <div
                  ref={popupRef}
                  className={s.content}
                  data-chips={props.multiple ? '' : undefined}
                  data-flipped={pos.flipped ? '' : undefined}
                  data-empty={pickable.length === 0 && groups.length === 0 ? '' : undefined}
                  style={{
                    left: `${pos.left}px`,
                    top: `${pos.top}px`,
                    width: props.multiple
                      ? `${anchorRect()?.width ?? 0}px`
                      : `calc(${anchorRect()?.width ?? 0}px + var(--combobox-extra-w))`,
                  }}
                >
                  {groups.length === 0 ? <div className={s.empty}>{emptyText}</div> : null}
                  <div
                    id={listId}
                    role="listbox"
                    aria-label={label}
                    aria-multiselectable={props.multiple || undefined}
                    className={s.list}
                  >
                    {groups.map((group, index) => (
                      <Fragment key={group.label ?? index}>
                        {index > 0 ? <div className={s.separator} aria-hidden="true" /> : null}
                        <div
                          role="group"
                          aria-labelledby={group.label ? `${idBase}-g${index}` : undefined}
                        >
                          {group.label ? (
                            <div id={`${idBase}-g${index}`} className={s.label}>
                              {group.label}
                            </div>
                          ) : null}
                          {group.options.map((option) => {
                            const at = pickable.indexOf(option)
                            const Icon = option.icon
                            return (
                              <ButtonBase
                                key={option.value}
                                ref={at >= 0 ? rowRef(at) : undefined}
                                id={optionId(option)}
                                role="option"
                                aria-selected={chosen.includes(option.value)}
                                tabIndex={-1}
                                disabled={option.disabled}
                                className={s.item}
                                data-active={activeOption === option ? '' : undefined}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => choose(option)}
                              >
                                {Icon ? <Icon aria-hidden="true" /> : null}
                                {option.description ? (
                                  <span className={s.stack}>
                                    <span className={`${s.text} ${s.title}`}>{option.label}</span>
                                    <span className={`${s.text} ${s.description}`}>{option.description}</span>
                                  </span>
                                ) : (
                                  <span className={s.text}>{option.label}</span>
                                )}
                                {chosen.includes(option.value) ? (
                                  <span className={s.indicator} aria-hidden="true">
                                    <Check />
                                  </span>
                                ) : null}
                              </ButtonBase>
                            )
                          })}
                        </div>
                      </Fragment>
                    ))}
                  </div>
                </div>,
                overlay?.root ?? document.body,
              )
            : null}
        </div>
      )}
    </FocusScope>
  )
}
