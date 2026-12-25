import { useCallback, useEffect, useState } from 'react'
import {
  loadToolCallFacts,
  saveToolCallConsumer,
  saveToolCallDefaults,
  type ModelCard,
  type ThinkingLevel,
  type ToolCallConsumer,
  type ToolCallFacts,
  type ToolCallSettingsFact,
  type ToolCallThinkingChoice,
} from '../../data/next/tool-call-next'
import { useT } from '../../i18n'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Select, type SelectOption } from '../../ui/Select'
import { useCurrentSpaceId } from '../../workspace/current'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock } from './SettingsPage'
import s from './SettingsLayout.module.css'

const ALL_LEVELS: readonly ThinkingLevel[] = ['off', 'low', 'medium', 'high', 'xhigh', 'max']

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
  if (current !== 'off' && levels.includes('on')) return 'on'
  if (current === 'on' && levels.includes('high')) return 'high'
  return model !== undefined && levels.includes(model.thinking.default) ? model.thinking.default : levels[0] ?? 'off'
}

function clampChoice(model: ModelCard | undefined, current: ToolCallThinkingChoice): ToolCallThinkingChoice {
  if (current === 'inherit') return current
  return levelsOf(model).includes(current) ? current : clampThinking(model, current)
}

export function ToolCallPanel({ enabled }: { enabled: boolean }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const [facts, setFacts] = useState<Facts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setError(null)
    try {
      setFacts(await loadToolCallFacts(spaceId))
    } catch (err) {
      setError(messageOf(err))
    }
  }, [spaceId])

  useEffect(() => { void load() }, [load])

  const write = async (work: () => Promise<void>): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  if (facts === null) {
    if (error !== null) return <LoadFailed title={t('toolCall.loadFailed')} error={error} retryLabel={t('extensions.retry')} onRetry={() => void load()} />
    return <p className={s.quiet} role="status">{t('toolCall.loading')}</p>
  }

  const saveDefaults = (patch: Partial<ToolCallSettingsFact>) =>
    void write(async () => {
      await saveToolCallDefaults(spaceId, { ...facts.settings, enabled, ...patch })
      setFacts(await loadToolCallFacts(spaceId))
    })
  const saveConsumer = (consumer: ToolCallConsumer, patch: Partial<ToolCallConsumer['override']>) =>
    void write(async () => {
      const row = await saveToolCallConsumer(spaceId, consumer, patch)
      setFacts((current) => (current === null ? current : { ...current, consumers: current.consumers.map((one) => (one.id === row.id ? row : one)) }))
    })

  return (
    <div className={s.stack} data-testid="tool-call-panel">
      <Defaults facts={facts} saving={saving} save={saveDefaults} />
      {facts.consumers.length > 0 ? (
        <SettingsBlock title={t('toolCall.perConsumer')}>
          <RowGroup>
            {facts.consumers.map((consumer) => (
              <ConsumerRow key={consumer.id} facts={facts} consumer={consumer} saving={saving} save={(patch) => saveConsumer(consumer, patch)} />
            ))}
          </RowGroup>
        </SettingsBlock>
      ) : null}
      {error !== null ? <p className={`${s.quiet} ${s.danger}`} role="alert">{`${t('toolCall.saveFailed')} · ${error}`}</p> : null}
    </div>
  )
}

function Defaults({ facts, saving, save }: { facts: Facts; saving: boolean; save: (patch: Partial<ToolCallSettingsFact>) => void }) {
  const t = useT()
  const { settings, providers, models } = facts
  const model = models.find((one) => one.providerId === settings.providerId && one.id === settings.modelId)
  const providerModels = models.filter((one) => one.providerId === settings.providerId)
  const levels = levelsOf(model)
  return (
    <SettingsBlock title={t('toolCall.defaults')}>
      <RowGroup>
        <Row label={t('toolCall.provider')} note={providers.length === 0 ? t('toolCall.noProviders') : null}>
          <Select
            label={t('toolCall.provider')}
            options={[{ value: '', label: t('toolCall.sessionModel') }, ...providers.map((provider) => ({ value: provider.id, label: provider.name }))]}
            value={settings.providerId}
            disabled={saving}
            onChange={(providerId) => {
              const first = providerId === '' ? undefined : models.find((one) => one.providerId === providerId)
              save({ providerId, modelId: first?.id ?? '', thinking: clampThinking(first, settings.thinking) })
            }}
          />
        </Row>
        {settings.providerId === '' ? null : (
          <Row label={t('toolCall.model')} note={providerModels.length > 0 && model === undefined ? <span className={s.warn}>{t('toolCall.pickModel')}</span> : null}>
            <Select
              label={t('toolCall.model')}
              placeholder={t(providerModels.length === 0 ? 'toolCall.noModels' : 'toolCall.pickModel')}
              options={providerModels.map((one) => ({ value: one.id, label: one.id }))}
              value={settings.modelId}
              disabled={saving || providerModels.length === 0}
              onChange={(modelId) => {
                const next = providerModels.find((one) => one.id === modelId)
                save({ modelId, thinking: clampThinking(next, settings.thinking) })
              }}
            />
          </Row>
        )}
        <Row label={t('toolCall.thinking')} note={levels.includes(settings.thinking) ? null : <span className={s.warn}>{t('toolCall.thinkingInvalid')}</span>}>
          <Select
            label={t('toolCall.thinking')}
            options={levels.map((level) => ({ value: level, label: t(`toolCall.thinking.${level}`) }))}
            value={settings.thinking}
            disabled={saving}
            onChange={(level) => save({ thinking: level as ThinkingLevel })}
          />
        </Row>
      </RowGroup>
    </SettingsBlock>
  )
}

const modelKeyOf = (providerId: string, modelId: string): string => (modelId === '' ? '' : JSON.stringify([providerId, modelId]))

function ConsumerRow({ facts, consumer, saving, save }: { facts: Facts; consumer: ToolCallConsumer; saving: boolean; save: (patch: Partial<ToolCallConsumer['override']>) => void }) {
  const t = useT()
  const { settings, providers, models } = facts
  const { override } = consumer
  const providerId = override.providerId || settings.providerId
  const effective = models.find((one) => one.providerId === providerId && one.id === (override.modelId || settings.modelId))
  const levels = levelsOf(effective)
  const value = modelKeyOf(providerId, override.modelId)
  const groups = [
    { options: [{ value: '', label: t('toolCall.inheritDefault') }] },
    ...providers.map((provider) => ({
      label: provider.name,
      options: models.filter((one) => one.providerId === provider.id).map((one) => ({ value: modelKeyOf(one.providerId, one.id), label: one.id })),
    })),
  ].filter((group) => group.options.length > 0)
  const thinkingOptions: SelectOption[] = [
    { value: 'inherit', label: t('toolCall.thinkingInherit') },
    ...levels.map((level) => ({ value: level, label: t('toolCall.thinkingAt', { level: t(`toolCall.thinking.${level}`) }) })),
  ]
  const thinkingFits = override.thinking === 'inherit' || levels.includes(override.thinking)
  return (
    <Row
      label={consumer.label}
      {...(consumer.description === null ? {} : { help: consumer.description })}
      note={thinkingFits ? null : <span className={s.warn}>{t('toolCall.thinkingInvalid')}</span>}
      wrap
      data-testid={`tool-call-consumer-${consumer.id}`}
    >
      <Select
        label={t('toolCall.modelOf', { name: consumer.label })}
        options={groups}
        value={value}
        placeholder={override.modelId}
        disabled={saving}
        onChange={(key) => {
          const [nextProvider, nextModel] = key === '' ? ['', ''] : (JSON.parse(key) as [string, string])
          const next = models.find((one) => one.providerId === (nextProvider || settings.providerId) && one.id === (nextModel || settings.modelId))
          save({ providerId: nextProvider, modelId: nextModel, thinking: clampChoice(next, override.thinking) })
        }}
      />
      <Select
        label={t('toolCall.thinkingOf', { name: consumer.label })}
        options={thinkingOptions}
        value={override.thinking}
        placeholder={t('toolCall.pickLevel')}
        disabled={saving}
        onChange={(thinking) => save({ thinking: thinking as ToolCallThinkingChoice })}
      />
    </Row>
  )
}
