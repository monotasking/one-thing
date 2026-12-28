import { useEffect, useMemo, useState } from 'react'
import { Search, Settings } from '../../components/icons'
import { useQuery } from '../../data/kernel'
import type { NextSkillsBackend, SkillSwitch } from '../../data/next/skills-next'
import { skillSwitchesBackend } from '../../data/skill-switches-source'
import { useT } from '../../i18n'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Row, RowEmpty, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock } from './SettingsPage'
import { SkillToolDialog } from './SkillToolDialog'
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
  const [opened, setOpened] = useState<string | null>(null)
  useEffect(() => {
    void backend.switches.refetch()
  }, [backend])
  const shown = useMemo(() => skillsNamed(data?.skills ?? [], query), [data, query])

  if (!data) {
    if (error) return <LoadFailed title={t('skills.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void backend.switches.refetch()} />
    return <p className={s.quiet} role="status">{t('skills.loading')}</p>
  }
  if (data.skills.length === 0 && data.unreadable.length === 0) return <RowGroup><RowEmpty>{t('skills.empty')}</RowEmpty></RowGroup>

  const groups = [
    { id: 'onething', title: t('skills.groupOwn') },
    { id: 'user', title: t('skills.groupUser') },
    { id: 'builtin', title: t('skills.groupBuiltin') },
  ].map((group) => ({ ...group, skills: shown.filter((skill) => skill.group === group.id) })).filter(({ skills }) => skills.length > 0)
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
      {shown.length === 0 && data.skills.length > 0 ? <p className={s.quiet} role="status">{t('skills.noMatch')}</p> : null}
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
                label={
                  <span className={s.toolName}>
                    <Tooltip content={skill.description}><span>{skill.name}</span></Tooltip>
                    {skill.tool ? <Badge variant="secondary">{t('skills.tool')}</Badge> : null}
                  </span>
                }
                note={skill.problems.length > 0 ? <div className={s.warn} data-testid="skill-problem">{skill.problems.map((problem) => <div key={problem}>{problem}</div>)}</div> : null}
              >
                {skill.tool ? <ToolControls skill={skill} onOpen={() => setOpened(skill.name)} /> : null}
                <Switch label={t('skills.toggleOf', { name: skill.name })} checked={skill.enabled} onChange={(enabled) => void backend.setEnabled.run({ names: [skill.name], enabled })} />
              </Row>
            ))}
          </RowGroup>
        </SettingsBlock>
      ))}
      {data.unreadable.length > 0 ? (
        <RowGroup data-testid="skills-unreadable">
          {data.unreadable.map(({ location, message }) => (
            <Row key={location} dense label={location.split('/').at(-2) ?? location} note={message} noteTone="danger" />
          ))}
        </RowGroup>
      ) : null}
      <SkillToolDialog backend={backend} skill={data.skills.find((skill) => skill.group === 'onething' && skill.name === opened) ?? null} onClose={() => setOpened(null)} />
    </div>
  )
}

function ToolControls({ skill, onOpen }: { skill: SkillSwitch; onOpen: () => void }) {
  const t = useT()
  const missing = skill.tool?.secrets.filter((secret) => !secret.filled).map((secret) => secret.name) ?? []
  return (
    <>
      {missing.length > 0 ? <span className={s.warn} data-testid="skill-missing">{t('skills.missingSecrets', { names: missing.join(', ') })}</span> : null}
      <IconButton icon={Settings} size="sm" label={t('skills.toolSettings', { name: skill.name })} data-testid="skill-tool-open" onClick={onOpen} />
    </>
  )
}
