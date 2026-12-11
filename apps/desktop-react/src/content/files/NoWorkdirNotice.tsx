import { useState } from 'react'
import { TriangleAlert } from '../../components/icons'
import { Alert, AlertAction, AlertDescription } from '../../ui/Alert'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { useInlineEdit } from '../../ui/inline-edit'
import type { TFn } from '../../i18n'
import { useAsyncPending } from '../../data/kernel'
import { canAddWorkdirLater, sessionMutation, useSessionsSource, workdirKey } from '../../data/sessions-source'
import { pickDirectoryNative } from '../../data/dialog-port'
import s from '../FilesPanel.module.css'

export function NoWorkdirNotice({ sessionId, t }: { sessionId: string; t: TFn }) {
  const setWorkingDirectory = useSessionsSource((st) => st.setWorkingDirectory)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const busy = useAsyncPending(sessionMutation, workdirKey(sessionId))

  const submit = async () => {
    const dir = value.trim()
    if (!dir || busy) return
    const outcome = await setWorkingDirectory(sessionId, dir)
    if (outcome.ok) {
      setEditing(false)
      setValue('')
      setError(null)
      return
    }
    setError(outcome.error)
  }

  const bind = async () => {
    if (busy) return
    const picked = await pickDirectoryNative({ title: t('files.bindTitle') })
    if (picked.kind === 'canceled') return
    if (picked.kind === 'unavailable') {
      setEditing(true)
      return
    }
    const outcome = await setWorkingDirectory(sessionId, picked.path)
    if (outcome.ok) return
    setValue(picked.path)
    setError(outcome.error)
    setEditing(true)
  }

  if (!editing) {
    return (
      <div className={s.notice}>
        <Alert role="status" data-testid="files-no-workdir">
          <TriangleAlert strokeWidth={1.75} aria-hidden="true" />
          <AlertDescription>{t('files.rootFallback')}</AlertDescription>
          
          {sessionId && canAddWorkdirLater() && (
            <AlertAction>
              <Button variant="link" size="xs" onClick={() => void bind()}>
                {t('files.bind')}
              </Button>
            </AlertAction>
          )}
        </Alert>
      </div>
    )
  }

  return (
    <Field
      layout="inline"
      labelHidden
      label={t('files.bindPlaceholder')}
      error={
        error ? (
          <span className={s.bindError}>
            {t('files.bindFailed')}
            <span className={s.noteDetail}>{error}</span>
          </span>
        ) : undefined
      }
      className={s.bindRow}
      data-testid="files-bind-row"
    >
      <BindInput
        value={value}
        invalid={Boolean(error)}
        placeholder={t('files.bindPlaceholder')}
        onValueChange={setValue}
        onSubmit={() => void submit()}
        onCancel={() => setEditing(false)}
      />
      
      <AsyncButton
        variant="primary"
        action={sessionMutation}
        pendingKey={workdirKey(sessionId)}
        pendingLabel={t('common.saving')}
        disabled={!value.trim()}
        onClick={() => void submit()}
      >
        {t('common.confirm')}
      </AsyncButton>
      <Button onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
    </Field>
  )
}

function BindInput({
  value,
  invalid,
  placeholder,
  onValueChange,
  onSubmit,
  onCancel,
}: {
  value: string
  invalid: boolean
  placeholder: string
  onValueChange: (v: string) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const field = useFieldControlProps()
  const edit = useInlineEdit({ controlId: field.id, onCommit: onSubmit, onCancel })
  return (
    <Input
      {...field}
      size="sm"
      className={s.bindInput}
      value={value}
      onValueChange={onValueChange}
      invalid={invalid}
      placeholder={placeholder}
      {...edit}
    />
  )
}
