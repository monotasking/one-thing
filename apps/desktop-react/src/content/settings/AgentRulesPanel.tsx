import { CircleAlert } from '../../components/icons'
import { useEffect, useMemo } from 'react'
import { AGENT_RULE_KINDS, ruleUsableFor, type AgentRuleCard, type AgentRuleKind, type AgentRulesBackend } from '../../data/agent-rules-backend'
import { agentRulesBackend } from '../../data/agent-rules-source'
import { useHomeDir } from '../../data/home-dir'
import { useAsyncPending, useMutation, useQuery } from '../../data/kernel'
import { useT, type TFn } from '../../i18n'
import { canRunClientActions, openLocalPath, revealLocalPath } from '../../platform/host'
import { notify } from '../../services/notify'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { HelpTip } from '../../ui/HelpTip'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { PathText } from '../../ui/PathText'
import { Select } from '../../ui/Select'
import { StatusDot } from '../../ui/StatusDot'
import { useCurrentSpaceId } from '../../workspace/current'
import { openFileAt } from '../viewer/open-target'
import shared from './Settings.module.css'
import s from './AgentRulesPanel.module.css'
import { Alert, AlertDescription, AlertTitle } from '../../ui/Alert'

export function AgentRulesPanel() {
  const t = useT()
  const backend = agentRulesBackend()
  const spaceId = useCurrentSpaceId()
  if (!backend) return null
  return <RulesBody backend={backend} spaceId={spaceId} t={t} />
}

function kindLabel(t: TFn, kind: AgentRuleKind): string {
  return t(`agentRules.kind.${kind}`)
}

function RulesBody({ backend, spaceId, t }: { backend: AgentRulesBackend; spaceId: string; t: TFn }) {
  const query = backend.view(spaceId)
  const { data, error, phase } = useQuery(query)
  const activateError = useMutation(backend.activate).error
  const home = useHomeDir()
  useEffect(() => {
    void query.ensure()
  }, [query])
  const files = useMemo(() => (data?.rules ?? []).filter((rule) => !rule.builtin), [data])

  if (!data) {
    if (error) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('agentRules.loadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
    return phase === 'initial' ? <div className={shared.sectionNote} role="status">{t('agentRules.loading')}</div> : null
  }
  const desktop = canRunClientActions()
  return (
    <div className={s.panel} data-testid="agent-rules">
      <div className={s.kinds}>
        {AGENT_RULE_KINDS.map((kind) => (
          <KindRow key={kind} backend={backend} kind={kind} active={data.active[kind]} rules={files} spaceId={spaceId} t={t} />
        ))}
        {activateError ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('agentRules.activateFailed')}</AlertTitle><AlertDescription>{activateError}</AlertDescription></Alert> : null}
      </div>

      <div className={s.filesHead}>
        <span className={s.filesTitle}>
          {t('agentRules.files')}
          <HelpTip content={t('agentRules.filesHelp')} />
        </span>
        <div className={s.actions}>
          {desktop ? (
            <Button variant="ghost" data-testid="agent-rules-reveal" onClick={() => void reportPath(revealLocalPath(data.dir), t)}>
              {t('agentRules.openFolder')}
            </Button>
          ) : null}
          <AsyncButton variant="ghost" action={backend.reload} pendingLabel={t('agentRules.reloading')} data-testid="agent-rules-reload" onClick={() => void backend.reload.run()}>
            {t('agentRules.reload')}
          </AsyncButton>
        </div>
      </div>
      <div className={s.dir} data-testid="agent-rules-dir">
        <PathText path={data.dir} home={home} />
      </div>
      {files.length === 0 ? (
        <div className={shared.sectionNote} data-testid="agent-rules-empty">{t('agentRules.empty')}</div>
      ) : (
        <ItemGroup>
          {files.map((rule) => (
            <RuleRow key={rule.name} rule={rule} desktop={desktop} t={t} />
          ))}
        </ItemGroup>
      )}
    </div>
  )
}

function KindRow({
  backend,
  kind,
  active,
  rules,
  spaceId,
  t,
}: {
  backend: AgentRulesBackend
  kind: AgentRuleKind
  active: string | null
  rules: readonly AgentRuleCard[]
  spaceId: string
  t: TFn
}) {
  const pending = useAsyncPending(backend.activate, kind)
  const options = useMemo(() => {
    const usable = rules.filter((rule) => ruleUsableFor(rule, kind) || rule.name === active).map((rule) => ({ value: rule.name, label: rule.name }))
    return [{ value: '', label: t('agentRules.builtin') }, ...usable]
  }, [rules, kind, active, t])
  const label = kindLabel(t, kind)
  return (
    <div className={shared.settingRow} data-testid="agent-rule-kind" data-kind={kind}>
      <span className={shared.settingRowLabel}>{label}</span>
      <Select
        size="sm"
        className={s.select}
        label={label}
        value={active ?? ''}
        disabled={pending}
        options={options}
        onChange={(value) => void backend.activate.run({ kind, name: value === '' ? null : value, spaceId })}
      />
    </div>
  )
}

function RuleRow({ rule, desktop, t }: { rule: AgentRuleCard; desktop: boolean; t: TFn }) {
  const kinds = rule.kinds.map((kind) => kindLabel(t, kind)).join(t('agentRules.listSep'))
  const meta = [t('agentRules.usedFor', { kinds }), rule.modelId ? t('agentRules.model', { model: rule.modelId }) : null].filter(Boolean).join(' · ')
  const file = rule.file
  return (
    <Item variant="outline" size="sm" data-testid="agent-rule" data-rule={rule.name}>
      <ItemContent>
        <ItemTitle>{rule.name}</ItemTitle>
        <ItemDescription>{meta}</ItemDescription>
        {rule.problems.map((problem) => (
          <span key={problem} className={s.problem} data-testid="agent-rule-problem">
            <StatusDot tone="warn" size="sm" />
            <span className={s.problemText}>{problem}</span>
          </span>
        ))}
        {rule.unknown.length > 0 ? (
          <span className={s.problem}>
            <StatusDot tone="warn" size="sm" />
            <span className={s.problemText}>{t('agentRules.unknownTools', { tools: rule.unknown.join(t('agentRules.listSep')) })}</span>
          </span>
        ) : null}
      </ItemContent>
      {file ? (
        <ItemActions>
          <Button data-testid="agent-rule-view" onClick={() => openFileAt(file)}>{t('agentRules.view')}</Button>
          {desktop ? (
            <Button data-testid="agent-rule-edit" onClick={() => void reportPath(openLocalPath(file), t)}>{t('agentRules.edit')}</Button>
          ) : null}
        </ItemActions>
      ) : null}
    </Item>
  )
}

async function reportPath(outcome: ReturnType<typeof openLocalPath>, t: TFn): Promise<void> {
  const done = await outcome
  if (done.ok || done.reason === 'unsupported') return
  notify({ level: 'error', source: 'settings.agentRules', title: t('agentRules.openFailed'), detail: done.error })
}
