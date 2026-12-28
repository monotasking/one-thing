import { useState } from 'react'
import { useAsyncPending } from '../../data/kernel'
import { skillSecretKey, type NextSkillsBackend, type SkillSwitch } from '../../data/next/skills-next'
import { useT } from '../../i18n'
import { X } from '../../components/icons'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { IconButton } from '../../ui/IconButton'
import { Row, RowGroup } from '../../ui/RowGroup'
import { SecretInput } from '../../ui/SecretInput'
import { Switch } from '../../ui/Switch'
import s from './SettingsLayout.module.css'

export function SkillToolDialog({ backend, skill, onClose }: { backend: NextSkillsBackend; skill: SkillSwitch | null; onClose: () => void }) {
  const tool = skill?.tool
  if (!skill || !tool) return null
  return (
    <Dialog open onClose={onClose} title={skill.name}>
      <RowGroup className={s.toolDialog} data-testid="skill-tool">
        <AutoRow backend={backend} skill={skill.name} auto={tool.auto} />
        {tool.secrets.map((secret) => <SecretRow key={secret.name} backend={backend} skill={skill.name} name={secret.name} filled={secret.filled} />)}
      </RowGroup>
    </Dialog>
  )
}

function AutoRow({ backend, skill, auto }: { backend: NextSkillsBackend; skill: string; auto: NonNullable<SkillSwitch['tool']>['auto'] }) {
  const t = useT()
  const saving = useAsyncPending(backend.setAuto, skill)
  const unavailable = auto === 'unavailable'
  return (
    <Row label={t('skills.autoRun')} help={t('skills.autoRunHelp')} note={unavailable ? t('skills.autoRunUnavailable') : null}>
      <Switch label={t('skills.autoRun')} checked={auto === 'on'} disabled={saving || unavailable} onChange={(on) => void backend.setAuto.run({ skill, auto: on })} />
    </Row>
  )
}

function SecretRow({ backend, skill, name, filled }: { backend: NextSkillsBackend; skill: string; name: string; filled: boolean }) {
  const t = useT()
  const [replacing, setReplacing] = useState(false)
  const [value, setValue] = useState('')
  const saving = useAsyncPending(backend.writeSecret, skillSecretKey(skill, name))
  const typing = !filled || replacing
  const save = async () => {
    if (value.trim() === '' || saving) return
    if ((await backend.writeSecret.run({ skill, name, value })) === undefined) return
    setValue('')
    setReplacing(false)
  }
  return (
    <Row label={<span className={s.mono}>{name}</span>} data-testid="skill-secret" data-secret-name={name} data-filled={filled ? '' : undefined}>
      {typing ? (
        <>
          <SecretInput
            className={s.toolSecret}
            value={value}
            aria-label={name}
            autoComplete="off"
            spellCheck={false}
            disabled={saving}
            revealLabel={t('skills.secretReveal')}
            hideLabel={t('skills.secretHide')}
            onValueChange={setValue}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) void save()
            }}
          />
          <Button data-testid="skill-secret-save" disabled={saving || value.trim() === ''} onClick={() => void save()}>{t('skills.secretSave')}</Button>
          {replacing ? <IconButton icon={X} label={t('common.cancel')} disabled={saving} onClick={() => { setReplacing(false); setValue('') }} /> : null}
        </>
      ) : (
        <>
          <span className={s.value}>{t('skills.secretFilled')}</span>
          <Button variant="ghost" disabled={saving} onClick={() => setReplacing(true)}>{t('skills.secretReplace')}</Button>
          <Button variant="ghost" disabled={saving} onClick={() => void backend.writeSecret.run({ skill, name, value: null })}>{t('skills.secretClear')}</Button>
        </>
      )}
    </Row>
  )
}
