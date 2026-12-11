import { useState } from 'react'
import { useAsyncPending, type AsyncSource } from '../../data/kernel'
import { HelpTip } from '../../ui/HelpTip'
import { Input } from '../../ui/Input'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { useT } from '../../i18n'
import { parseFieldNumber, type SettingsFieldSpec } from './settings-schema-fields'
import shared from './Settings.module.css'
import s from './SettingsSchemaForm.module.css'

export interface SettingsSchemaFormProps {
  readonly fields: readonly SettingsFieldSpec[]
  readonly value: Readonly<Record<string, unknown>>
  readonly source: AsyncSource
  readonly pendingKeyOf: (key: string) => string
  readonly commit: (key: string, value: unknown) => Promise<string | undefined>
}

export function SettingsSchemaForm({ fields, value, source, pendingKeyOf, commit }: SettingsSchemaFormProps) {
  return (
    <div className={s.form} data-testid="settings-schema-form">
      {fields.map((field) => (
        <FieldRow key={field.key} field={field} value={value[field.key]} source={source} pendingKey={pendingKeyOf(field.key)} commit={commit} />
      ))}
    </div>
  )
}

function FieldRow({
  field,
  value,
  source,
  pendingKey,
  commit,
}: {
  field: SettingsFieldSpec
  value: unknown
  source: AsyncSource
  pendingKey: string
  commit: (key: string, value: unknown) => Promise<string | undefined>
}) {
  const t = useT()
  const saving = useAsyncPending(source, pendingKey)
  const [error, setError] = useState<string | undefined>(undefined)
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)

  const write = async (next: unknown): Promise<boolean> => {
    setError(undefined)
    const failed = await commit(field.key, next)
    setError(failed)
    return failed === undefined
  }

  const shownText = draft ?? (value === undefined || value === null ? '' : String(value))
  const commitDraft = async () => {
    if (draft === null || draft === String(value ?? '')) {
      setDraft(null)
      setInvalid(false)
      return
    }
    if (field.kind === 'number') {
      const parsed = parseFieldNumber(draft, field)
      if (parsed === undefined) {
        setInvalid(true)
        return
      }
      setInvalid(false)
      if (await write(parsed)) setDraft(null)
      return
    }
    if (await write(draft)) setDraft(null)
  }

  const control = (() => {
    switch (field.kind) {
      case 'switch':
        return <Switch label={field.label} checked={value === true} disabled={saving} onChange={(on) => void write(on)} />
      case 'choice': {
        const options = (field.options ?? []).map((one) => ({ value: one.value, label: one.label }))
        const current = typeof value === 'string' ? value : ''
        return options.length <= 4 ? (
          <Segmented label={field.label} value={current} options={options} disabled={saving} onChange={(next) => void write(next)} />
        ) : (
          <Select label={field.label} value={current} options={options} disabled={saving} onChange={(next) => void write(next)} />
        )
      }
      case 'number':
      case 'text':
        return (
          <Input
            className={field.kind === 'number' ? s.number : s.text}
            size="sm"
            value={shownText}
            invalid={invalid || undefined}
            inputMode={field.kind === 'number' ? (field.integer ? 'numeric' : 'decimal') : undefined}
            autoComplete="off"
            spellCheck={false}
            aria-label={field.label}
            aria-busy={saving || undefined}
            data-setting-key={field.key}
            onValueChange={(next) => {
              setDraft(next)
              setInvalid(false)
            }}
            onBlur={() => void commitDraft()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void commitDraft()
              }
            }}
          />
        )
    }
  })()

  const note = invalid
    ? rangeNote(t, field)
    : error
      ? `${t('extensions.saveFailed')} · ${error}`
      : saving && (field.kind === 'number' || field.kind === 'text')
        ? t('extensions.saving')
        : undefined

  return (
    <div className={s.entry} data-testid="settings-field" data-setting-key={field.key}>
      <div className={shared.settingRow}>
        <div className={s.words}>
          {field.help ? (
            <div className={`${shared.settingRowLabel} ${shared.withHelp}`}>
              {field.label}
              <HelpTip content={field.help} />
            </div>
          ) : (
            <div className={shared.settingRowLabel}>{field.label}</div>
          )}
        </div>
        {control}
      </div>
      {note ? (
        <div className={s.note} role={invalid || error ? 'alert' : 'status'}>
          {note}
        </div>
      ) : null}
    </div>
  )
}

function rangeNote(t: ReturnType<typeof useT>, field: SettingsFieldSpec): string {
  if (field.min !== undefined && field.max !== undefined) {
    return t(field.integer ? 'extensions.integerBetween' : 'extensions.numberBetween', { min: field.min, max: field.max })
  }
  return t(field.integer ? 'extensions.integerOnly' : 'extensions.numberOnly')
}
