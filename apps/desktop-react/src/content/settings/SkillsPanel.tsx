import { useEffect, useMemo, useState } from 'react'
import { CircleAlert, Search } from '../../components/icons'
import { useQuery } from '../../data/kernel'
import type { NextSkillsBackend, SkillSwitch } from '../../data/next/skills-next'
import { skillSwitchesBackend } from '../../data/skill-switches-source'
import { useT } from '../../i18n'
import { Alert, AlertDescription, AlertTitle } from '../../ui/Alert'
import { Button } from '../../ui/Button'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { Input } from '../../ui/Input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Switch } from '../../ui/Switch'
import shared from './Settings.module.css'
import s from './SkillsPanel.module.css'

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
  const { data, error } = useQuery(backend.switches)
  const [query, setQuery] = useState('')
  useEffect(() => {
    void backend.switches.refetch()
  }, [backend])
  const shown = useMemo(() => skillsNamed(data ?? [], query), [data, query])

  if (!data) {
    if (error) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('skills.loadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
    return <div className={shared.sectionNote} role="status">{t('skills.loading')}</div>
  }
  if (data.length === 0) return <Empty variant="outline"><EmptyHeader><EmptyTitle>{t('skills.empty')}</EmptyTitle></EmptyHeader></Empty>

  const groups = [
    { title: t('skills.groupOwn'), skills: shown.filter((skill) => skill.own) },
    { title: t('skills.groupUser'), skills: shown.filter((skill) => !skill.own) },
  ].filter(({ skills }) => skills.length > 0)
  const switchShown = (enabled: boolean) => {
    const names = shown.filter((skill) => skill.enabled !== enabled).map((skill) => skill.name)
    void backend.setEnabled.run({ names, enabled })
  }
  return (
    <div className={s.panel} data-testid="skills-panel">
      <div className={s.bar}>
        <Input
          className={s.search}
          size="sm"
          prefix={<Search strokeWidth={1.75} />}
          value={query}
          onValueChange={setQuery}
          placeholder={t('skills.search')}
          aria-label={t('skills.search')}
          data-testid="skills-search"
        />
        <Button size="sm" variant="ghost" disabled={shown.every((skill) => skill.enabled)} data-testid="skills-all-on" onClick={() => switchShown(true)}>{t('skills.allOn')}</Button>
        <Button size="sm" variant="ghost" disabled={shown.every((skill) => !skill.enabled)} data-testid="skills-all-off" onClick={() => switchShown(false)}>{t('skills.allOff')}</Button>
      </div>
      {shown.length === 0 ? (
        <div className={shared.sectionNote} role="status">{t('skills.noMatch')}</div>
      ) : (
        groups.map(({ title, skills }) => (
          <section key={title} className={s.group} aria-label={title} data-testid="skills-group">
            <div className={shared.sectionTitle}>{title}</div>
            <ItemGroup>
              {skills.map((skill) => (
                <Item key={skill.name} variant="outline" size="sm" data-testid="skill-row" data-skill-name={skill.name}>
                  <ItemContent>
                    <ItemTitle>{skill.name}</ItemTitle>
                    <ItemDescription>{skill.description}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Switch label={t('skills.toggleOf', { name: skill.name })} checked={skill.enabled} onChange={(enabled) => void backend.setEnabled.run({ names: [skill.name], enabled })} />
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          </section>
        ))
      )}
    </div>
  )
}
