import { memo, useEffect, useMemo, useRef } from 'react'
import type { MouseEvent } from 'react'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import { Search } from '../../components/icons'
import {
  buildProviderGroups,
  ensureVisibleCatalogs,
  modelMutation,
  selectKey,
  useCatalogRecord,
  useCurrentModelSelection,
  useModelReadings,
  useProviderOptions,
  useProviderPrefs,
  useModelsSource,
  useThinkingSaving,
  useThinkingState,
} from '../../data/models-source'
import type { ModelSelection, ThinkingState } from '../../data/models-source'
import { useAsyncPending } from '../../data/kernel'
import { formatQuantity } from '../../format/quantity'
import { formatPrice } from '../../providers/projection'
import type { ThinkingRung } from '../../providers/store'
import { filterProviders, thinkingLabel } from '../transitions'
import { useComposerStoreOf } from '../store'
import { useComposerSessionId } from '../session-context'
import { useListSelection } from '../../ui/a11y/list-selection'
import { FocusScope } from '../../focus/FocusScope'
import { ButtonBase } from '../../ui/ButtonBase'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import { Radio, RadioGroup } from '../../ui/Radio'
import { Select } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { Button } from '../../ui/Button'
import { LOCAL_MODE_KINDS } from '../../providers/families'
import {
  acpOptionPendingKey,
  acpOptionsKey,
  acpOptionsQuery,
  setAcpOptionMutation,
} from '../../data/acp-options-source'
import { useQuery } from '../../data/kernel'
import { acpAgentsQuery, sourceOf, startAcpAgentsSource } from '../../data/acp-agents-source'
import { acpProviderIdOf, agentDisplayNameOf, splitPickerSections } from '../agent-rows'
import { claimAgentOptions } from '../agent-claims'
import { useAcpSessionState } from '../../data/acp-session-state-source'
import type { AgentRowStatus } from '../agent-rows'
import { ProviderGlyph } from '../../providers/components/ProviderGlyph'
import { Tooltip } from '../../ui/Tooltip'
import { HelpTip } from '../../ui/HelpTip'
import type { MessageKey } from '../../i18n'
import type { ACPAgentState, ACPSessionOption } from '@shared/ipc/acp'
import s from './Composer.module.css'
import { ModelPickerMenu } from './ModelPickerMenu'

function LegacyDrawerModelPicker() {
  const t = useT()
  const sessionId = useComposerSessionId()
  const query = useComposerStoreOf(sessionId, (st) => st.modelQuery)
  const setQuery = useComposerStoreOf(sessionId, (st) => st.setModelQuery)
  const choose = useComposerStoreOf(sessionId, (st) => st.chooseModel)
  const ref = useRef<HTMLInputElement>(null)

  const providers = useProviderOptions(sessionId)
  const prefs = useProviderPrefs(sessionId)
  const catalogIds = useMemo(() => providers.map((p) => p.id), [providers])
  const catalog = useCatalogRecord(catalogIds, sessionId)
  const current = useCurrentModelSelection(sessionId)
  const switching = useAsyncPending(modelMutation, selectKey(sessionId))

  useEffect(() => {
    void ensureVisibleCatalogs(current)
  }, [current])

  const groups = useMemo(
    () => filterProviders(buildProviderGroups(providers, prefs, catalog, current), query),
    [providers, prefs, catalog, current, query],
  )

  useEffect(() => {
    void acpAgentsQuery.ensure()
    void startAcpAgentsSource()
  }, [])
  const { data: agentRoster } = useQuery(acpAgentsQuery)
  const acpProviderId = useMemo(() => acpProviderIdOf(providers), [providers])
  const { modelGroups, agentRows } = useMemo(
    () => splitPickerSections({ groups, acpProviderId, agents: agentRoster, current, query }),
    [groups, acpProviderId, agentRoster, current, query],
  )

  const boundAgentName = useMemo(
    () => (isAgentSelection(current) ? agentDisplayNameOf(agentRoster, current.model) : null),
    [current, agentRoster],
  )

  const rows = useMemo(
    () => [
      ...modelGroups.flatMap((g) => g.models.map((m) => ({ providerId: g.id, model: m.model }))),
      ...agentRows.map((row) => ({ providerId: row.providerId, model: row.model })),
    ],
    [modelGroups, agentRows],
  )

  const currentIndex = rows.findIndex((row) =>
    row.providerId === current?.provider && row.model === current?.model,
  )
  const { active, move, select, rowRef } = useListSelection({
    count: rows.length, loop: false, initialActive: Math.max(0, currentIndex),
  })
  const previousQuery = useRef(query)

  useEffect(() => {
    const queryChanged = previousQuery.current !== query
    previousQuery.current = query
    if (!query.trim()) select(Math.max(0, currentIndex))
    else if (queryChanged) select(0)
  }, [query, currentIndex, select])

  const commit = (index: number) => {
    if (switching) return
    const row = rows[index]
    if (!row) return
    choose(sessionId || null, row.providerId, row.model)
  }

  const pick = (index: number) => (e: MouseEvent) => {
    e.preventDefault()
    select(index)
    commit(index)
  }

  const offsets = useMemo(() => {
    const out = new Map<string, number>()
    let at = 0
    for (const g of modelGroups) {
      out.set(g.id, at)
      at += g.models.length
    }
    return out
  }, [modelGroups])
  const agentOffset = rows.length - agentRows.length

  return (
    <FocusScope scope="drawer" activateOnMount restingTarget={() => ref.current}>
      {({ scopeProps }) => (
        <div {...scopeProps} data-model-picker="">
          <div className={s.pickCols}>
            <div className={s.pickListCol}>
              
              <div className={s.modelSearch} data-focus-ring="text">
                <Search className={s.searchIcon} strokeWidth={2} aria-hidden="true" />
                <input
                  ref={ref}
                  className={s.modelSearchInput}
                  value={query}
                  placeholder={t('composer.modelSearch')}
                  aria-label={t('composer.modelSearch')}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      move(e.key === 'ArrowDown' ? 1 : -1)
                      return
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commit(active)
                    }
                  }}
                />
              </div>
              
              <div className={s.pickListCell}>
                
                <div className={s.pickScroll}>
                  {rows.length === 0 && (
                    <div className={s.pickEmpty}>{t(query.trim() ? 'composer.noMatch' : 'composer.noModels')}</div>
                  )}
                  
                  {boundAgentName !== null && modelGroups.length > 0 && (
                    <div className={s.pickLeaveAgentNote} data-testid="picker-leave-agent-note">
                      {t('composer.pickerLeaveAgent', { name: boundAgentName })}
                    </div>
                  )}
                  {modelGroups.map((g, groupIndex) => (
                    <div key={g.id} data-testid={`picker-group-${g.id}`}>
                      
                      {(g.section === undefined || modelGroups[groupIndex - 1]?.section !== g.section) && (
                        <div className={s.provHead}>{g.provider}</div>
                      )}
                      {g.models.map((m, index) => {
                        const i = (offsets.get(g.id) ?? 0) + index
                        return (
                          <ButtonBase
                            key={m.model}
                            ref={rowRef(i)}
                            className={i === active ? `${s.pickRow} ${s.pickSel}` : s.pickRow}
                            onMouseDown={pick(i)}
                            data-testid={`picker-row-${g.id}-${m.model}`}
                          >
                            <span className={s.pickMono}>{m.model}</span>
                            {g.tag && <span className={s.pickTag}>{g.tag}</span>}
                            {m.free && <Badge variant="secondary">{t('providers.priceFree')}</Badge>}
                            
                            <span>
                              {m.contextLength === null ? '' : formatQuantity(m.contextLength)}
                            </span>
                          </ButtonBase>
                        )
                      })}
                    </div>
                  ))}
                  {agentRows.length > 0 && (
                    <div data-testid="picker-agent-group">
                      <div className={s.provHead}>{t('agents.pickerGroup')}</div>
                      {agentRows.map((row, index) => {
                        const i = agentOffset + index
                        const missing = row.status === 'missing'
                        const button = (
                          <ButtonBase
                            key={`${row.providerId}:${row.model}`}
                            ref={rowRef(i)}
                            className={[s.pickRow, i === active ? s.pickSel : null, missing ? s.pickRowMissing : null]
                              .filter(Boolean)
                              .join(' ')}
                            onMouseDown={pick(i)}
                            data-testid={`picker-agent-${row.model}`}
                            data-agent-missing={missing ? 'true' : undefined}
                          >
                            
                            <ProviderGlyph familyId={row.glyphKey} label={row.label} custom={row.custom} />
                            <span className={s.pickAgentName}>{row.label}</span>
                            {row.agent && (
                              <span className={s.pickSource} data-testid="picker-agent-source">
                                {t(AGENT_SOURCE_KEY[sourceOf(row.agent)])}
                              </span>
                            )}
                            {row.status && <span className={s.pickStatus}>{t(AGENT_STATUS_KEY[row.status])}</span>}
                          </ButtonBase>
                        )
                        return missing && row.agent ? (
                          <Tooltip key={`${row.providerId}:${row.model}`} content={installHowOf(t, row.agent)}>
                            {button}
                          </Tooltip>
                        ) : (
                          button
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <ModelDetailCard selection={current} agentName={boundAgentName} />
          </div>
        </div>
      )}
    </FocusScope>
  )
}

const AGENT_SOURCE_KEY: Record<'builtin' | 'registry' | 'user', MessageKey> = {
  builtin: 'agents.groupBuiltin',
  registry: 'agents.groupRegistry',
  user: 'agents.groupUser',
}

const AGENT_STATUS_KEY: Record<AgentRowStatus, MessageKey> = {
  missing: 'agents.statusMissing',
  ready: 'agents.statusReady',
  running: 'agents.statusRunning',
}

function installHowOf(t: TFn, agent: ACPAgentState): string {
  const npm = agent.manifest?.install?.npm
  if (npm) return t('agents.pickerMissingNpm', { command: `npm i -g ${npm}` })
  const hint = agent.manifest?.install?.hint
  return hint ? t('agents.pickerMissingHint', { hint }) : t('agents.pickerMissing')
}

const ModelDetailCard = memo(function ModelDetailCard({
  selection,
  agentName,
}: {
  selection: ModelSelection | null
  agentName: string | null
}) {
  if (isAgentSelection(selection)) {
    return <AgentOptionsCard agentId={selection.model} agentName={agentName ?? selection.model} />
  }
  return <ProviderModelCard selection={selection} />
})

function isAgentSelection(selection: ModelSelection | null): selection is ModelSelection {
  return selection !== null && Boolean(selection.model) && LOCAL_MODE_KINDS[selection.provider] === 'acp'
}

function ProviderModelCard({ selection }: { selection: ModelSelection | null }) {
  const t = useT()
  const readings = useModelReadings(selection)
  const sessionId = useComposerSessionId()
  const thinking = useThinkingState(selection)
  const setThinking = useModelsSource((st) => st.setThinking)
  const saving = useThinkingSaving(selection, sessionId)

  if (!selection?.model) return null

  const unknown =
    readings.contextLength === null && readings.pricing === null && !thinking.supported

  return (
    <Card className={s.modelCard} bordered={false} data-testid="model-detail-card">
      
      <div className={s.modelCardName}>{selection.model}</div>
      {readings.contextLength !== null && (
        <div className={s.modelCardRow}>
          <span>{t('composer.modelWindow')}</span>
          <b>{formatQuantity(readings.contextLength)}</b>
        </div>
      )}
      {readings.pricing !== null && (
        <div className={s.modelCardRow}>
          <span>{t('composer.modelPrice')}</span>
          <b>
            {readings.free ? t('providers.priceFree') : t('composer.modelPriceValue', {
              input: formatPrice(readings.pricing.input),
              output: formatPrice(readings.pricing.output),
            })}
          </b>
        </div>
      )}
      
      {unknown && <div className={s.modelCardNote}>{t('composer.modelCardUnknown')}</div>}
      <ThinkingLadder
        t={t}
        thinking={thinking}
        saving={saving}
        onPick={(rung) => {
          void setThinking(selection, rung, sessionId)
        }}
      />
    </Card>
  )
}

function AgentOptionsCard({ agentId, agentName }: { agentId: string; agentName: string }) {
  const t = useT()
  const sessionId = useComposerSessionId() || null
  const query = acpOptionsQuery.get(acpOptionsKey(agentId, sessionId))
  const snapshot = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const liveState = useAcpSessionState(sessionId ?? '')
  const state = liveState && liveState.agentId === agentId ? liveState : null

  const view = snapshot.data
  const options = state ? state.configOptions : view?.options
  const claims = useMemo(
    () => (options ? claimAgentOptions(options, state?.modes) : null),
    [options, state?.modes],
  )
  const live = state ? true : Boolean(view?.live)
  const nothing = claims !== null && !claims.mode && !claims.model && !claims.thought && claims.rest.length === 0

  return (
    <Card className={s.modelCard} bordered={false} data-testid="agent-options-card">
      
      <div className={s.modelCardName}>{agentName}</div>
      {!claims && snapshot.phase === 'initial' && !snapshot.error && (
        <div className={s.modelCardNote}>{t('composer.agentOptionsLoading')}</div>
      )}
      {snapshot.error && !state && (
        <>
          <div className={s.modelCardNote} role="alert">
            {t('composer.agentOptionsFailed', { error: snapshot.error })}
          </div>
          <Button size="sm" onClick={() => void query.refetch()}>
            {t('composer.agentOptionsRetry')}
          </Button>
        </>
      )}
      {nothing && (
        <div className={s.modelCardNote}>
          {live ? t('composer.agentOptionsNone') : t('composer.agentOptionsDraftEmpty')}
        </div>
      )}
      {claims?.mode?.kind === 'option' && (
        <AgentOptionSelect agentId={agentId} sessionId={sessionId} option={claims.mode.option} />
      )}
      {claims?.mode?.kind === 'modes' && (
        <div className={s.thinkBlock} data-testid="agent-mode-readonly">
          <div className={s.thinkHead}>{t('composer.agentModeLabel')}</div>
          <div className={s.modelCardRow}>
            <b>{claims.mode.name}</b>
          </div>
          <div className={s.modelCardNote}>{t('composer.agentModeReadonly')}</div>
        </div>
      )}
      {claims?.model && (
        <>
          <AgentOptionSelect agentId={agentId} sessionId={sessionId} option={claims.model} />
          
          <div className={s.modelCardNote} data-testid="agent-model-note">
            {t('composer.agentModelNote', { name: agentName })}
          </div>
        </>
      )}
      {claims?.thought && <AgentThoughtLadder agentId={agentId} sessionId={sessionId} option={claims.thought} />}
      {claims?.rest.map((option) =>
        option.type === 'boolean' ? (
          <AgentOptionSwitch key={option.id} agentId={agentId} sessionId={sessionId} option={option} />
        ) : (
          <AgentOptionSelect key={option.id} agentId={agentId} sessionId={sessionId} option={option} />
        ),
      )}
      {claims && !live && !nothing && <div className={s.modelCardNote}>{t('composer.agentOptionsDraft')}</div>}
    </Card>
  )
}

function useAgentOptionWrite(agentId: string, sessionId: string | null, option: ACPSessionOption) {
  const saving = useAsyncPending(setAcpOptionMutation, acpOptionPendingKey(agentId, sessionId, option.id))
  const write = (value: string) => {
    if (value === option.currentValue) return
    void setAcpOptionMutation.run({ agentId, sessionId, optionId: option.id, value })
  }
  return { saving, write }
}

function AgentOptionSelect({
  agentId,
  sessionId,
  option,
}: {
  agentId: string
  sessionId: string | null
  option: ACPSessionOption
}) {
  const { saving, write } = useAgentOptionWrite(agentId, sessionId, option)
  const choices = useMemo(
    () =>
      option.choices.map((choice) => ({
        value: choice.value,
        label: choice.group ? `${choice.group} · ${choice.name}` : choice.name,
      })),
    [option.choices],
  )
  return (
    <div className={s.thinkBlock} aria-busy={saving} data-agent-option={option.id}>
      <div className={s.thinkHead}>{option.name}</div>
      <Select
        size="sm"
        className={s.agentOptionSelect}
        label={option.name}
        options={choices}
        value={option.currentValue}
        disabled={saving}
        onChange={write}
      />
    </div>
  )
}

function AgentThoughtLadder({
  agentId,
  sessionId,
  option,
}: {
  agentId: string
  sessionId: string | null
  option: ACPSessionOption
}) {
  const { saving, write } = useAgentOptionWrite(agentId, sessionId, option)
  return (
    <div className={s.thinkBlock} data-agent-option={option.id}>
      <div className={s.thinkHead}>{option.name}</div>
      <RadioGroup
        className={s.thinkLadder}
        label={option.name}
        value={option.currentValue}
        onChange={write}
        disabled={saving}
        aria-busy={saving}
      >
        {option.choices.map((choice) => (
          <Radio key={choice.value} value={choice.value} className={s.thinkRung}>
            <span className={s.thinkRungName}>{choice.name}</span>
            {choice.description && <span className={s.thinkRungNote}>{choice.description}</span>}
          </Radio>
        ))}
      </RadioGroup>
    </div>
  )
}

function AgentOptionSwitch({
  agentId,
  sessionId,
  option,
}: {
  agentId: string
  sessionId: string | null
  option: ACPSessionOption
}) {
  const { saving, write } = useAgentOptionWrite(agentId, sessionId, option)
  return (
    <div className={`${s.thinkBlock} ${s.agentOptionSwitchRow}`} aria-busy={saving} data-agent-option={option.id}>
      <div className={s.thinkHead}>{option.name}</div>
      <Switch
        checked={option.currentValue === 'true'}
        label={option.name}
        disabled={saving}
        onChange={(next) => write(next ? 'true' : 'false')}
      />
    </div>
  )
}

function ThinkingLadder({
  t,
  thinking,
  saving,
  onPick,
}: {
  t: TFn
  thinking: ThinkingState
  saving: boolean
  onPick: (rung: ThinkingRung) => void
}) {
  if (!thinking.supported) {
    return (
      <div className={s.thinkBlock}>
        <div className={s.thinkHead}>{t('composer.thinkLabel')}</div>
        <div className={s.modelCardNote}>{t('composer.thinkNone')}</div>
      </div>
    )
  }

  const rungs: ThinkingRung[] = [
    ...(thinking.toggleable ? (['off'] as ThinkingRung[]) : []),
    ...(thinking.levels.length === 0 ? (['on'] as ThinkingRung[]) : thinking.levels),
  ]
  const value: ThinkingRung = thinking.on ? (thinking.level ?? 'on') : 'off'

  return (
    <div className={s.thinkBlock}>
      
      {thinking.toggleable ? (
        <div className={s.thinkHead}>{t('composer.thinkLabel')}</div>
      ) : (
        <div className={`${s.thinkHead} ${s.thinkHeadWithHelp}`}>
          {t('composer.thinkLabel')}
          <HelpTip content={t('composer.thinkAlwaysOnHelp')} />
        </div>
      )}
      <RadioGroup
        className={s.thinkLadder}
        label={t('composer.thinkLabel')}
        value={value}
        onChange={(next) => onPick(next as ThinkingRung)}
        disabled={saving}
        aria-busy={saving}
      >
        {rungs.map((rung) => (
          <Radio key={rung} value={rung} className={s.thinkRung}>
            <span className={s.thinkRungName}>{thinkingLabel(t, rung, thinking.levelLabels)}</span>
          </Radio>
        ))}
      </RadioGroup>
    </div>
  )
}


export function DrawerModelPicker() {
  const sessionId = useComposerSessionId()
  const providers = useProviderOptions(sessionId)
  const current = useCurrentModelSelection(sessionId)
  const acpProviderId = useMemo(() => acpProviderIdOf(providers), [providers])
  if (acpProviderId || isAgentSelection(current)) return <LegacyDrawerModelPicker />
  return <ModelPickerMenu />
}
