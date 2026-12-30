import { useAsyncPending } from '../../data/kernel'
import { skillSecretKey, type NextSkillsBackend, type SkillSwitch } from '../../data/next/skills-next'
import { useT } from '../../i18n'
import { Dialog } from '../../ui/Dialog'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { SecretRow } from './SecretRow'
import s from './SettingsLayout.module.css'

export function SkillToolDialog({ backend, skill, onClose }: { backend: NextSkillsBackend; skill: SkillSwitch | null; onClose: () => void }) {
  const tool = skill?.tool
  if (!skill || !tool) return null
  return (
    <Dialog open onClose={onClose} title={skill.name}>
      <RowGroup className={s.toolDialog} data-testid="skill-tool">
        <AutoRow backend={backend} skill={skill.name} auto={tool.auto} />
        {tool.secrets.map((secret) => <ToolSecret key={secret.name} backend={backend} skill={skill.name} name={secret.name} filled={secret.filled} />)}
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

function ToolSecret({ backend, skill, name, filled }: { backend: NextSkillsBackend; skill: string; name: string; filled: boolean }) {
  const saving = useAsyncPending(backend.writeSecret, skillSecretKey(skill, name))
  return <SecretRow name={name} filled={filled} saving={saving} save={async (value) => (await backend.writeSecret.run({ skill, name, value })) !== undefined} />
}
