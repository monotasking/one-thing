import { useEffect, useMemo, useState } from 'react'
import { Search } from '../../components/icons'
import { useQuery } from '../../data/kernel'
import type { NextSkillsBackend, SkillSwitch } from '../../data/next/skills-next'
import { skillSwitchesBackend } from '../../data/skill-switches-source'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { Row, RowEmpty, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock } from './SettingsPage'
import s from './SettingsLayout.module.css'

export function SkillsPanel() {
  const backend = skillSwitchesBackend()
  if (!backend) return null
  return <SkillSwitches backend={backend} />
}

export function skillsNamed(skills: readonly SkillSwitch[], query: string): readonly SkillSwitch[] {
  const wanted = query.trim().toLowerCase()
  return wanted === '' ? skills : skills.filter((skill) => skill.name.toLowerCase().includes(wanted))
}

function SkillSwitches({ backend }: { backend: NextSkillsBackend }) {
  const t = useT()
  const { data, error, inflight } = useQuery(backend.switches)
  const [query, setQuery] = useState('')
  useEffect(() => {
    void backend.switches.refetch()
  }, [backend])
  const shown = useMemo(() => skillsNamed(data ?? [], query), [data, query])

  if (!data) {
    if (error) return <LoadFailed title={t('skills.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void backend.switches.refetch()} />
    return <p className={s.quiet} role="status">{t('skills.loading')}</p>
  }
  if (data.length === 0) return <RowGroup><RowEmpty>{t('skills.empty')}</RowEmpty></RowGroup>

  const groups = [
    { id: 'own', title: t('skills.groupOwn'), skills: shown.filter((skill) => skill.own) },
    { id: 'user', title: t('skills.groupUser'), skills: shown.filter((skill) => !skill.own) },
  ].filter(({ skills }) => skills.length > 0)
  const switchAll = (skills: readonly SkillSwitch[], enabled: boolean) => {
    const names = skills.filter((skill) => skill.enabled !== enabled).map((skill) => skill.name)
    void backend.setEnabled.run({ names, enabled })
  }
  return (
    <div className={s.stack} data-testid="skills-panel">
      <Input
        className={s.search}
        prefix={<Search strokeWidth={1.75} />}
        value={query}
        onValueChange={setQuery}
        placeholder={t('skills.search')}
        aria-label={t('skills.search')}
        data-testid="skills-search"
      />
      {shown.length === 0 ? <p className={s.quiet} role="status">{t('skills.noMatch')}</p> : null}
      {groups.map(({ id, title, skills }) => (
        <SettingsBlock
          key={id}
          title={title}
          testId="skills-group"
          actions={
            <>
              <Button variant="ghost" disabled={skills.every((skill) => skill.enabled)} data-testid="skills-all-on" onClick={() => switchAll(skills, true)}>{t('skills.allOn')}</Button>
              <Button variant="ghost" disabled={skills.every((skill) => !skill.enabled)} data-testid="skills-all-off" onClick={() => switchAll(skills, false)}>{t('skills.allOff')}</Button>
            </>
          }
        >
          <RowGroup>
            {skills.map((skill) => (
              <Row
                key={skill.name}
                dense
                data-testid="skill-row"
                data-skill-name={skill.name}
                label={<Tooltip content={skill.description}><span>{skill.name}</span></Tooltip>}
              >
                <Switch label={t('skills.toggleOf', { name: skill.name })} checked={skill.enabled} onChange={(enabled) => void backend.setEnabled.run({ names: [skill.name], enabled })} />
              </Row>
            ))}
          </RowGroup>
        </SettingsBlock>
      ))}
    </div>
  )
}
