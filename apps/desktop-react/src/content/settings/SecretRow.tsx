import { useState } from 'react'
import { X } from '../../components/icons'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Row } from '../../ui/RowGroup'
import { SecretInput } from '../../ui/SecretInput'
import s from './SettingsLayout.module.css'

export interface SecretRowProps {
  readonly name: string
  readonly title?: string | null
  readonly help?: string | null
  readonly filled: boolean
  readonly saving: boolean
  readonly save: (value: string | null) => Promise<boolean>
}

export function SecretRow({ name, title, help, filled, saving, save }: SecretRowProps) {
  const t = useT()
  const [replacing, setReplacing] = useState(false)
  const [value, setValue] = useState('')
  const typing = !filled || replacing
  const submit = async () => {
    if (value.trim() === '' || saving || !(await save(value))) return
    setValue('')
    setReplacing(false)
  }
  return (
    <Row label={title ?? <span className={s.mono}>{name}</span>} {...(help ? { help } : {})} data-testid="secret-row" data-secret-name={name} data-filled={filled ? '' : undefined}>
      {typing ? (
        <>
          <SecretInput
            className={s.toolSecret}
            value={value}
            aria-label={title ?? name}
            autoComplete="off"
            spellCheck={false}
            disabled={saving}
            revealLabel={t('skills.secretReveal')}
            hideLabel={t('skills.secretHide')}
            onValueChange={setValue}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submit()
            }}
          />
          <Button data-testid="secret-save" disabled={saving || value.trim() === ''} onClick={() => void submit()}>{t('skills.secretSave')}</Button>
          {replacing ? <IconButton icon={X} label={t('common.cancel')} disabled={saving} onClick={() => { setReplacing(false); setValue('') }} /> : null}
        </>
      ) : (
        <>
          <span className={s.value}>{t('skills.secretFilled')}</span>
          <Button variant="ghost" disabled={saving} onClick={() => setReplacing(true)}>{t('skills.secretReplace')}</Button>
          <Button variant="ghost" disabled={saving} onClick={() => void save(null)}>{t('skills.secretClear')}</Button>
        </>
      )}
    </Row>
  )
}
