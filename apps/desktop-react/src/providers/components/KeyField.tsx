import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Eye, EyeOff } from '../../components/icons'
import { focusElement } from '../../focus/target'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { useInlineEdit } from '../../ui/inline-edit'
import { Input, type InputProps } from '../../ui/Input'
import s from './ServiceDetail.module.css'

const MASK = `${'•'.repeat(17)} `

interface KeyFieldProps {
  label: string
  atRest: NonNullable<InputProps['atRest']>
  saving: boolean
  testId: string
  tail?: string
  rest?: string
  autoFocus?: boolean
  onReveal?: () => Promise<string | null>
  onSave: (secret: string) => Promise<boolean>
  onCancel?: () => void
}

export function KeyField({ label, atRest, saving, testId, tail, rest, autoFocus, onReveal, onSave, onCancel }: KeyFieldProps) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const swapping = useRef(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [original, setOriginal] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const field = () => box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
  const typed = (draft ?? '').trim()
  const dirty = typed !== '' && typed !== original
  const sealed = draft === null && tail !== undefined && !revealed

  useEffect(() => {
    if (autoFocus) focusElement(box.current?.querySelector<HTMLElement>('input'))
  }, [autoFocus])
  useLayoutEffect(() => {
    if (!swapping.current) return
    swapping.current = false
    const input = field()
    focusElement(input)
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [revealed])

  const drop = () => {
    setDraft(null)
    setOriginal(null)
    setRevealed(false)
  }
  const save = async () => {
    if (!dirty || saving || !(await onSave(typed))) return
    drop()
    field()?.blur()
  }
  const cancel = () => {
    drop()
    field()?.blur()
    onCancel?.()
  }
  const toggle = async () => {
    if (!revealed && draft === null && original === null) {
      const secret = await onReveal?.()
      if (secret == null) return
      setOriginal(secret)
    }
    swapping.current = true
    setRevealed(!revealed)
  }
  const edit = useInlineEdit({ onCommit: () => void save(), onCancel: cancel })

  const action = saving ? <span className={s.hint} role="status">{t('common.saving')}</span> : (
    <span className={s.keyActions}>
      {dirty || revealed ? <Button variant="primary" size="xs" className={dirty ? undefined : s.waiting} data-testid={`${testId}-save`} onClick={() => void save()}>{t('providers.keySave')}</Button> : null}
      {dirty || onReveal ? (
        <span className={s.eye} data-shown={dirty || revealed ? '' : undefined}>
          <IconButton size="xs" icon={revealed ? EyeOff : Eye} label={t(revealed ? 'providers.keyHide' : 'providers.keyReveal')} pressed={revealed} testId={`${testId}-reveal`} onMouseDown={(event) => event.preventDefault()} onClick={() => void toggle()} />
        </span>
      ) : null}
    </span>
  )
  return (
    <div
      ref={box}
      className={s.key}
      data-testid={testId}
      onBlur={(event) => {
        if (swapping.current || event.currentTarget.contains(event.relatedTarget)) return
        if (dirty) return setRevealed(false)
        drop()
        onCancel?.()
      }}
    >
      <Input
        size="sm"
        variant="inline"
        atRest={atRest}
        wrap={revealed}
        type={sealed ? 'text' : 'password'}
        value={draft ?? (revealed ? original : tail === undefined ? '' : MASK + tail) ?? ''}
        onValueChange={setDraft}
        placeholder={rest}
        aria-label={label}
        readOnly={saving}
        autoComplete="off"
        spellCheck={false}
        action={action}
        onKeyDown={edit.onKeyDown}
        onBlur={edit.onBlur}
        onFocus={(event) => {
          edit.onFocus(event)
          if (sealed) event.currentTarget.select()
        }}
        onMouseDown={(event) => {
          if (!sealed || event.button !== 0) return
          event.preventDefault()
          focusElement(event.currentTarget)
          event.currentTarget.select()
        }}
        onSelect={(event) => {
          const { selectionStart, selectionEnd, value } = event.currentTarget
          if (sealed && (selectionEnd ?? 0) - (selectionStart ?? 0) < value.length) event.currentTarget.select()
        }}
      />
    </div>
  )
}
