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
import { PathText } from '../../ui/PathText'
import { Row, RowEmpty, RowGroup } from '../../ui/RowGroup'
import { Select } from '../../ui/Select'
import { useCurrentSpaceId } from '../../workspace/current'
import { openFileAt } from '../viewer/open-target'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock } from './SettingsPage'
import s from './SettingsLayout.module.css'

export function AgentRulesPanel() {
  const backend = agentRulesBackend()
  const spaceId = useCurrentSpaceId()
  return backend ? <RulesBody backend={backend} spaceId={spaceId} /> : null
}

function RulesBody({ backend, spaceId }: { backend: AgentRulesBackend; spaceId: string }) {
  const t = useT()
  const query = backend.view(spaceId)
  const { data, error, phase, inflight } = useQuery(query)
  const activateError = useMutation(backend.activate).error
  const home = useHomeDir()
  useEffect(() => {
    void query.ensure()
  }, [query])
  const files = useMemo(() => (data?.rules ?? []).filter((rule) => !rule.builtin), [data])

  if (!data) {
    if (error) return <LoadFailed title={t('agentRules.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void query.refetch()} />
    return phase === 'initial' ? <p className={s.quiet} role="status">{t('agentRules.loading')}</p> : null
  }
  const desktop = canRunClientActions()
  return (
    <div className={s.stack} data-testid="agent-rules">
      <SettingsBlock title={t('agentRules.which')}>
        <RowGroup>
          {AGENT_RULE_KINDS.map((kind) => (
            <KindRow key={kind} backend={backend} kind={kind} active={data.active[kind]} rules={files} spaceId={spaceId} />
          ))}
        </RowGroup>
        {activateError ? <p className={`${s.quiet} ${s.danger}`} role="alert">{`${t('agentRules.activateFailed')} · ${activateError}`}</p> : null}
      </SettingsBlock>

      <SettingsBlock
        title={t('agentRules.files')}
        help={t('agentRules.filesHelp')}
        actions={
          <>
            <AsyncButton variant="ghost" action={backend.reload} pendingLabel={t('agentRules.reloading')} data-testid="agent-rules-reload" onClick={() => void backend.reload.run()}>
              {t('agentRules.reload')}
            </AsyncButton>
            {desktop ? (
              <Button variant="ghost" data-testid="agent-rules-reveal" onClick={() => void reportPath(revealLocalPath(data.dir), t)}>
                {t('agentRules.openFolder')}
              </Button>
            ) : null}
          </>
        }
      >
        <RowGroup>
          {desktop ? null : (
            <Row label={t('agentRules.folder')} data-testid="agent-rules-dir">
              <PathText path={data.dir} home={home} />
            </Row>
          )}
          {files.length === 0 ? <RowEmpty data-testid="agent-rules-empty">{t('agentRules.empty')}</RowEmpty> : null}
          {files.map((rule) => <RuleRow key={rule.name} rule={rule} desktop={desktop} />)}
        </RowGroup>
      </SettingsBlock>
    </div>
  )
}

function KindRow({ backend, kind, active, rules, spaceId }: { backend: AgentRulesBackend; kind: AgentRuleKind; active: string | null; rules: readonly AgentRuleCard[]; spaceId: string }) {
  const t = useT()
  const pending = useAsyncPending(backend.activate, kind)
  const options = useMemo(() => {
    const usable = rules.filter((rule) => ruleUsableFor(rule, kind) || rule.name === active).map((rule) => ({ value: rule.name, label: rule.name }))
    return [{ value: '', label: t('agentRules.builtin') }, ...usable]
  }, [rules, kind, active, t])
  const label = t(`agentRules.kind.${kind}`)
  return (
    <Row label={label} data-testid="agent-rule-kind" data-kind={kind}>
      <Select
        label={label}
        value={active ?? ''}
        disabled={pending}
        options={options}
        onChange={(value) => void backend.activate.run({ kind, name: value === '' ? null : value, spaceId })}
      />
    </Row>
  )
}

function RuleRow({ rule, desktop }: { rule: AgentRuleCard; desktop: boolean }) {
  const t = useT()
  const separator = t('agentRules.listSep')
  const kinds = rule.kinds.map((kind) => t(`agentRules.kind.${kind}`)).join(separator)
  const problems = [...rule.problems, ...(rule.unknown.length > 0 ? [t('agentRules.unknownTools', { tools: rule.unknown.join(separator) })] : [])]
  const file = rule.file
  return (
    <Row
      data-testid="agent-rule"
      data-rule={rule.name}
      label={rule.name}
      note={problems.length > 0 ? problems.map((problem) => <div key={problem} className={s.warn} data-testid="agent-rule-problem">{problem}</div>) : null}
    >
      <span className={s.value}>{[kinds, rule.modelId].filter(Boolean).join(separator)}</span>
      {file && desktop ? <Button data-testid="agent-rule-edit" onClick={() => void reportPath(openLocalPath(file), t)}>{t('agentRules.edit')}</Button> : null}
      {file && !desktop ? <Button data-testid="agent-rule-view" onClick={() => openFileAt(file)}>{t('agentRules.view')}</Button> : null}
    </Row>
  )
}

async function reportPath(outcome: ReturnType<typeof openLocalPath>, t: TFn): Promise<void> {
  const done = await outcome
  if (done.ok || done.reason === 'unsupported') return
  notify({ level: 'error', source: 'settings.agentRules', title: t('agentRules.openFailed'), detail: done.error })
}
