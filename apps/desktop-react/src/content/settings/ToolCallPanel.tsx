import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  loadToolCallFacts,
  saveToolCallConsumer,
  saveToolCallDefaults,
  type ModelCard,
  type ProviderCard,
  type ThinkingLevel,
  type ToolCallConsumer,
  type ToolCallFacts,
  type ToolCallSettingsFact,
  type ToolCallThinkingChoice,
} from '../../data/next/tool-call-next'
import { ChevronDown, ChevronRight, CircleAlert } from '../../components/icons'
import { useT, type TFn } from '../../i18n'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Select, type SelectOption } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import shared from './Settings.module.css'
import s from './ToolCallPanel.module.css'
import { Alert, AlertDescription, AlertTitle } from '../../ui/Alert'

/**
 * 「工具调用模型」扩展的详情面(登记在 `extension-panels.tsx`)。
 *
 * 为什么不是自动画的表单:这一页要拉**当前空间真实登记着**的服务商与模型(以及模型自己
 * 声明的思考档),还要把每个用过工具调用模型的扩展画成一条可展开的行。自动表单只会画
 * 标量,画不出这两件事。
 *
 * 三张状态表:
 *  · 生命周期:住在扩展详情的「设置」一节;目录与配置各一个空间一份,进出不丢;
 *  · UI 生命:首载「正在读取」;读不到一行原话;没有服务商 / 没有消费者各一句;超量纵 向滚;
 *  · UI 交互:下拉与开关即改即存,存的时候整块禁用;失败的原话画在顶上,下一次改动不 带着旧错。
 */

const ALL_LEVELS: readonly ThinkingLevel[] = ['off', 'low', 'medium', 'high']

type Facts = ToolCallFacts

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function levelsOf(model: ModelCard | undefined): readonly ThinkingLevel[] {
  if (model === undefined) return ALL_LEVELS
  return model.thinking.levels.length === 0 ? ['off'] : model.thinking.levels
}

function clampThinking(model: ModelCard | undefined, current: ThinkingLevel): ThinkingLevel {
  const levels = levelsOf(model)
  if (levels.includes(current)) return current
  return model !== undefined && levels.includes(model.thinking.default) ? model.thinking.default : levels[0] ?? 'off'
}

function clampChoice(model: ModelCard | undefined, current: ToolCallThinkingChoice): ToolCallThinkingChoice {
  if (current === 'inherit') return current
  return levelsOf(model).includes(current) ? current : clampThinking(model, current)
}

export function ToolCallPanel() {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const [facts, setFacts] = useState<Facts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const load = useCallback(async (): Promise<void> => {
    setError(null)
    try {
      setFacts(await loadToolCallFacts(spaceId))
    } catch (err) {
      setError(messageOf(err))
    }
  }, [spaceId])

  useEffect(() => { void load() }, [load])

  const saveDefaults = useCallback(async (patch: Partial<ToolCallSettingsFact>): Promise<void> => {
    if (facts === null || saving) return
    setSaving(true)
    setError(null)
    try {
      await saveToolCallDefaults(spaceId, { ...facts.settings, ...patch })
      // 总配置一变,每个消费者的生效值也跟着变;整份重拉,别让行头写着旧的。
      setFacts(await loadToolCallFacts(spaceId))
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setSaving(false)
    }
  }, [facts, saving, spaceId])

  const saveConsumer = useCallback(async (consumer: ToolCallConsumer, patch: Partial<Pick<ToolCallConsumer['override'], 'providerId' | 'modelId' | 'thinking'>>): Promise<void> => {
    if (facts === null || saving) return
    setSaving(true)
    setError(null)
    try {
      const row = await saveToolCallConsumer(spaceId, consumer, patch)
      setFacts((current) => (current === null ? current : { ...current, consumers: current.consumers.map((one) => (one.id === row.id ? row : one)) }))
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setSaving(false)
    }
  }, [facts, saving, spaceId])

  if (facts === null) {
    if (error !== null) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('toolCall.loadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
    return <div className={shared.sectionNote} role="status">{t('toolCall.loading')}</div>
  }

  return (
    <div className={s.panel} data-testid="tool-call-panel">
      {error !== null ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('toolCall.saveFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      <DefaultsBlock facts={facts} saving={saving} t={t} save={saveDefaults} />
      <ConsumersBlock facts={facts} saving={saving} t={t} open={open} setOpen={setOpen} save={saveConsumer} />
    </div>
  )
}

function DefaultsBlock({
  facts,
  saving,
  t,
  save,
}: {
  facts: Facts
  saving: boolean
  t: TFn
  save: (patch: Partial<ToolCallSettingsFact>) => void
}) {
  const { settings, providers, models } = facts
  const model = models.find((one) => one.providerId === settings.providerId && one.id === settings.modelId)
  const providerOptions: SelectOption[] = [
    { value: '', label: t('toolCall.sessionModel') },
    ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
  ]
  const providerModels = settings.providerId === '' ? [] : models.filter((one) => one.providerId === settings.providerId)
  const modelOptions: SelectOption[] = settings.providerId === ''
    ? [{ value: '', label: t('toolCall.sessionModel') }]
    : providerModels.length === 0
      ? [{ value: '', label: t('toolCall.noModels') }]
      : providerModels.map((one) => ({ value: one.id, label: one.id }))
  const thinkingLevels = levelsOf(model)
  const thinkingOptions = thinkingLevels.map((level) => ({ value: level, label: t(`toolCall.thinking.${level}`) }))
  const thinkingInvalid = !thinkingLevels.includes(settings.thinking)

  return (
    <section className={s.block}>
      <header className={s.head}>
        <div>
          <div className={s.title}>{t('toolCall.defaults')}</div>
          <div className={s.hint}>{t('toolCall.defaultsHelp')}</div>
        </div>
      </header>
      <div className={s.rows}>
        <Row label={t('toolCall.enabled')} hint={t('toolCall.enabledHelp')}>
          <Switch
            label={t('toolCall.enabled')}
            checked={settings.enabled}
            disabled={saving}
            onChange={(on) => save({ enabled: on })}
          />
        </Row>
        <Row label={t('toolCall.provider')}>
          <Select
            label={t('toolCall.provider')}
            size="sm"
            className={s.control}
            options={providerOptions}
            value={settings.providerId}
            disabled={saving}
            onChange={(providerId) => {
              const first = providerId === '' ? undefined : models.find((one) => one.providerId === providerId)
              save({ providerId, modelId: first?.id ?? '', thinking: clampThinking(first, settings.thinking) })
            }}
          />
        </Row>
        <Row
          label={t('toolCall.model')}
          hint={settings.providerId === ''
            ? t('toolCall.modelSessionHint')
            : settings.modelId === '' && providerModels.length > 0 ? t('toolCall.pickModel') : undefined}
        >
          <Select
            label={t('toolCall.model')}
            size="sm"
            className={s.control}
            options={modelOptions}
            value={settings.modelId}
            disabled={saving || settings.providerId === ''}
            onChange={(modelId) => {
              const next = models.find((one) => one.providerId === settings.providerId && one.id === modelId)
              save({ modelId, thinking: clampThinking(next, settings.thinking) })
            }}
          />
        </Row>
        <Row label={t('toolCall.thinking')} hint={thinkingInvalid ? t('toolCall.thinkingInvalid') : t('toolCall.thinkingDefaultHint')}>
          <Select
            label={t('toolCall.thinking')}
            size="sm"
            className={s.control}
            options={thinkingOptions}
            value={settings.thinking}
            disabled={saving}
            onChange={(level) => save({ thinking: level as ThinkingLevel })}
          />
        </Row>
      </div>
      {!settings.enabled ? <div className={s.note}>{t('toolCall.disabledNote')}</div> : null}
      {providers.length === 0 ? <div className={s.note}>{t('toolCall.noProviders')}</div> : null}
    </section>
  )
}

function ConsumersBlock({
  facts,
  saving,
  t,
  open,
  setOpen,
  save,
}: {
  facts: Facts
  saving: boolean
  t: TFn
  open: ReadonlySet<string>
  setOpen: (next: ReadonlySet<string>) => void
  save: (consumer: ToolCallConsumer, patch: Partial<ToolCallConsumer['override']>) => void
}) {
  const { consumers, settings } = facts
  const toggle = (id: string): void => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }
  return (
    <section className={s.block}>
      <header className={s.head}>
        <div>
          <div className={s.title}>{t('toolCall.perConsumer')}</div>
          <div className={s.hint}>{t('toolCall.perConsumerHelp')}</div>
        </div>
      </header>
      {consumers.length === 0 ? <div className={s.note}>{t('toolCall.noConsumers')}</div> : (
        <div className={s.consumers}>
          {consumers.map((consumer) => (
            <ConsumerRow
              key={consumer.id}
              consumer={consumer}
              settings={settings}
              providers={facts.providers}
              models={facts.models}
              expanded={open.has(consumer.id)}
              saving={saving}
              t={t}
              onToggle={() => toggle(consumer.id)}
              save={(patch) => save(consumer, patch)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function ConsumerRow({
  consumer,
  settings,
  providers,
  models,
  expanded,
  saving,
  t,
  onToggle,
  save,
}: {
  consumer: ToolCallConsumer
  settings: ToolCallSettingsFact
  providers: ProviderCard[]
  models: ModelCard[]
  expanded: boolean
  saving: boolean
  t: TFn
  onToggle: () => void
  save: (patch: Partial<ToolCallConsumer['override']>) => void
}) {
  const override = consumer.override
  const effectiveProviderId = override.providerId || settings.providerId
  const effectiveModelId = override.modelId || settings.modelId
  const effectiveModel = models.find((one) => one.providerId === effectiveProviderId && one.id === effectiveModelId)
  const providerName = effectiveProviderId === '' ? t('toolCall.sessionModel') : (providers.find((one) => one.id === effectiveProviderId)?.name ?? effectiveProviderId)
  const modelName = effectiveModelId === '' ? t('toolCall.sessionModel') : effectiveModelId
  const where = providerName === modelName ? providerName : `${providerName} · ${modelName}`
  const thinkingLabel = t(`toolCall.thinking.${consumer.effective.thinking}`)
  const sourceLabel = t(`toolCall.source.${consumer.effective.source}`)

  const providerOptions: SelectOption[] = [
    { value: '', label: t('toolCall.inheritDefault') },
    ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
  ]
  const providerForModels = override.providerId === '' ? settings.providerId : override.providerId
  const providerModels = providerForModels === '' ? [] : models.filter((one) => one.providerId === providerForModels)
  const modelOptions: SelectOption[] = override.providerId === ''
    ? [
        { value: '', label: t('toolCall.inheritDefault') },
        ...providerModels.map((one) => ({ value: one.id, label: one.id })),
      ]
    : providerModels.length === 0
      ? [{ value: '', label: t('toolCall.noModels') }]
      : providerModels.map((one) => ({ value: one.id, label: one.id }))
  const thinkingLevels = levelsOf(effectiveModel)
  const thinkingOptions: SelectOption[] = [
    { value: 'inherit', label: t('toolCall.inheritDefault') },
    ...thinkingLevels.map((level) => ({ value: level, label: t(`toolCall.thinking.${level}`) })),
  ]
  const thinkingInvalid = override.thinking !== 'inherit' && !thinkingLevels.includes(override.thinking)
  const active = override.providerId !== '' || override.modelId !== '' || override.thinking !== 'inherit'

  return (
    <div className={s.consumer} data-testid={`tool-call-consumer-${consumer.id}`}>
      <ButtonBase
        className={s.consumerHead}
        aria-expanded={expanded}
        onClick={onToggle}
        data-testid={`tool-call-consumer-toggle-${consumer.id}`}
      >
        {expanded ? <ChevronDown className={s.chevron} /> : <ChevronRight className={s.chevron} />}
        <span className={s.consumerLabel}>{consumer.label}</span>
        <span className={s.consumerSummary}>{`${where} · ${thinkingLabel}`}</span>
        <span className={s.source}>{sourceLabel}</span>
      </ButtonBase>
      {expanded ? (
        <div className={s.consumerBody}>
          {consumer.description !== null ? <div className={s.note}>{consumer.description}</div> : null}
          <Row label={t('toolCall.provider')}>
            <Select
              label={t('toolCall.provider')}
              size="sm"
              className={s.control}
              options={providerOptions}
              value={override.providerId}
              disabled={saving}
              onChange={(providerId) => {
                // 跟默认时用总的模型来夹思考档;选了服务商就用它的第一型。
                const first = providerId === ''
                  ? models.find((one) => one.providerId === settings.providerId && one.id === settings.modelId)
                  : models.find((one) => one.providerId === providerId)
                save({
                  providerId,
                  modelId: providerId === '' ? '' : first?.id ?? '',
                  thinking: clampChoice(first, override.thinking),
                })
              }}
            />
          </Row>
          <Row
            label={t('toolCall.model')}
            hint={override.providerId !== '' && providerModels.length === 0
              ? t('toolCall.noModels')
              : override.providerId !== '' && override.modelId === '' && providerModels.length > 0 ? t('toolCall.pickModel') : undefined}
          >
            <Select
              label={t('toolCall.model')}
              size="sm"
              className={s.control}
              options={modelOptions}
              value={override.modelId}
              disabled={saving || (override.providerId !== '' && providerModels.length === 0)}
              onChange={(modelId) => {
                const next = models.find((one) => one.providerId === providerForModels && one.id === modelId)
                save({ modelId, thinking: clampChoice(next, override.thinking) })
              }}
            />
          </Row>
          <Row label={t('toolCall.thinking')} hint={thinkingInvalid ? t('toolCall.thinkingInvalid') : t('toolCall.thinkingConsumerHint')}>
            <Select
              label={t('toolCall.thinking')}
              size="sm"
              className={s.control}
              options={thinkingOptions}
              value={override.thinking}
              disabled={saving}
              onChange={(thinking) => save({ thinking: thinking as ToolCallThinkingChoice })}
            />
          </Row>
          <div className={s.consumerFoot}>
            <span className={s.note}>{t('toolCall.consumerEffective', { where })}</span>
            {active ? (
              <Button variant="ghost" size="sm" disabled={saving} onClick={() => save({ providerId: '', modelId: '', thinking: 'inherit' })}>
                {t('toolCall.reset')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className={s.row}>
      <div className={s.rowWords}>
        <div className={s.label}>{label}</div>
        {hint !== undefined ? <div className={s.rowHint}>{hint}</div> : null}
      </div>
      {children}
    </div>
  )
}
