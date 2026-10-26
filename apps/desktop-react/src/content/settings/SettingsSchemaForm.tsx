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

/**
 * **按说明画的那一节表单**(S4-c,扩展详情页用;哪几格画由 `settings-schema-fields.ts` 定)。
 *
 * 一格一行,与设置页别处 `.settingRow` 同一个横排形:左边名字 + 一句说明,右边控件 —— 开关 / 选一个(≤ 4 项是分段器,
 * 多了是下拉)/ 数字框 / 文字框。行底下那一格只在**写着**或**写失败**时出现。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:跟着详情页挂、跟着它卸;文字框与数字框的草稿是**这一格本地**的(打字中不是决定),失焦或回车才写,写成了
 * 草稿收回、显示后端那一份;没改就失焦什么都不写。
 * UI 生命状态:值是调用方给的那一份(query 的 keep-previous,重拉不清屏);写失败那一格保留草稿并画一行原话(律②)。
 * UI 交互状态:开关与选一个是**即点即写**、乐观上屏、写着的时候禁灰(律③,按格:`pendingKeyOf(key)`);文字框写着的时候
 * 照样能打(下一次失焦再写),行底下说一句「正在保存」;数字框打了不合的数(不是数、不是整数、出了上下限)时边转红、
 * 说清范围,不写;rest / hover / focus 由 `ui/` 件自己画。
 */
export interface SettingsSchemaFormProps {
  readonly fields: readonly SettingsFieldSpec[]
  readonly value: Readonly<Record<string, unknown>>
  /** 写那一只 mutation(忙态按格读)。 */
  readonly source: AsyncSource
  readonly pendingKeyOf: (key: string) => string
  /** 写一格。答 undefined = 成了;答一句话 = 没成,原话。 */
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
  /** 文字 / 数字框正在打的那一份;null = 没在改,显示后端那一份。 */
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
