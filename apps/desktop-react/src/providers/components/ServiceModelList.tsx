import { useMemo, useState } from 'react'
import { RotateCw, Search, Star } from '../../components/icons'
import { AsyncButton } from '../../ui/AsyncButton'
import { Badge } from '../../ui/Badge'
import { Checkbox } from '../../ui/Checkbox'
import { Input } from '../../ui/Input'
import { frozenFlagOf, useFrozenFlags } from '../../ui/list-placement'
import { MenuItem } from '../../ui/Menu'
import { RowEmpty, RowGroup } from '../../ui/RowGroup'
import { Select } from '../../ui/Select'
import { Tooltip } from '../../ui/Tooltip'
import { useT } from '../../i18n'
import type { MessageKey, TFn } from '../../i18n'
import { formatQuantity } from '../../format/quantity'
import { formatPrice } from '../projection'
import { isFreePrice } from '../../data/models-view'
import type { AsyncSource } from '../../data/kernel'
import type { ProviderBilling, ServiceModel, ServiceThinkingLevel } from '../../data/provider-settings'
import { MoreMenu } from '../../content/settings/MoreMenu'
import { SettingsBlock } from '../../content/settings/SettingsPage'
import s from './ServiceModelList.module.css'

const LEVEL_LABEL: Readonly<Record<ServiceThinkingLevel, MessageKey>> = {
  off: 'composer.thinkOff',
  on: 'composer.thinkOn',
  minimal: 'composer.thinkMinimal',
  low: 'composer.thinkLow',
  medium: 'composer.thinkMedium',
  high: 'composer.thinkHigh',
  xhigh: 'composer.thinkXhigh',
  max: 'composer.thinkMax',
}
const FALLBACK = ''
const SEARCH_FROM = 12

export interface ShownModelsControl {
  readonly models: readonly string[]
  readonly defaultModel: string | null
  readonly onShown: (modelId: string, shown: boolean) => void
  readonly onDefault: (modelId: string) => void
}

export function ServiceModelList({
  providerId,
  models,
  billing,
  shown,
  placementToken,
  pendingOf,
  onThinking,
  note,
  help,
  refresh,
}: {
  providerId: string
  models: readonly ServiceModel[]
  billing: ProviderBilling
  shown?: ShownModelsControl
  placementToken?: string
  pendingOf: (modelId: string) => boolean
  onThinking: (modelId: string, level: ServiceThinkingLevel | null) => void
  note?: string
  help?: string
  refresh?: { readonly action: AsyncSource; readonly pendingKey: string; readonly label: string; readonly onRefresh: () => void }
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const checked = useMemo(() => new Set(shown?.models), [shown?.models])
  const placement = useFrozenFlags(models, (model) => model.id, (model) => checked.has(model.id), placementToken)
  const rows = useMemo(() => {
    const wanted = query.trim().toLowerCase()
    const first = (model: ServiceModel) => frozenFlagOf(placement, model.id, checked.has(model.id))
    const matching = models.filter((model) => model.id.toLowerCase().includes(wanted))
    return [...matching.filter(first), ...matching.filter((model) => !first(model))]
  }, [models, query, placement, checked])
  return (
    <SettingsBlock
      title={t('modelServices.modelsTitle')}
      {...(help ? { help } : {})}
      testId={`service-models-${providerId}`}
      {...(refresh
        ? {
            actions: (
              <AsyncButton
                variant="ghost"
                action={refresh.action}
                pendingKey={refresh.pendingKey}
                pendingLabel={t('modelServices.listRefreshPending')}
                aria-label={refresh.label}
                onClick={refresh.onRefresh}
                data-testid={`service-models-refresh-${providerId}`}
              >
                <RotateCw aria-hidden="true" />
                {t('modelServices.listRefresh')}
              </AsyncButton>
            ),
          }
        : {})}
    >
      {note ? <p className={s.note} role="status">{note}</p> : null}
      {models.length >= SEARCH_FROM ? (
        <Input
          type="search"
          className={s.search}
          value={query}
          onValueChange={setQuery}
          prefix={<Search strokeWidth={1.75} />}
          placeholder={t('modelServices.modelSearch')}
          aria-label={t('modelServices.modelSearch')}
          data-testid={`service-models-search-${providerId}`}
        />
      ) : null}
      <RowGroup>
        {rows.length === 0 ? <RowEmpty>{t(models.length === 0 ? 'providers.catalogEmpty' : 'modelServices.modelSearchEmpty')}</RowEmpty> : null}
        {rows.map((model) => (
          <ModelRow
            key={model.id}
            providerId={providerId}
            model={model}
            billing={billing}
            {...(shown ? { shown, checked: checked.has(model.id), only: checked.has(model.id) && checked.size === 1 } : { checked: true, only: false })}
            pending={pendingOf(model.id)}
            onThinking={(level) => onThinking(model.id, level)}
          />
        ))}
      </RowGroup>
    </SettingsBlock>
  )
}

function readingsOf(t: TFn, model: ServiceModel, billing: ProviderBilling): string[] {
  const readings = model.contextWindow === null ? [] : [`${t('providers.colCtx')} ${formatQuantity(model.contextWindow)}`]
  if (billing === 'metered' && model.price !== null && !isFreePrice(model.price)) {
    readings.push(t('modelServices.priceIn', { price: formatPrice(model.price.input) }), t('modelServices.priceOut', { price: formatPrice(model.price.output) }))
  }
  return readings
}

function ModelRow({
  providerId,
  model,
  billing,
  shown,
  checked,
  only,
  pending,
  onThinking,
}: {
  providerId: string
  model: ServiceModel
  billing: ProviderBilling
  shown?: ShownModelsControl
  checked: boolean
  only: boolean
  pending: boolean
  onThinking: (level: ServiceThinkingLevel | null) => void
}) {
  const t = useT()
  const { levels, configured, fallback } = model.thinking
  const isDefault = shown?.defaultModel === model.id
  const free = billing === 'metered' && model.price !== null && isFreePrice(model.price)
  const readings = readingsOf(t, model, billing)
  return (
    <div className={s.model} data-off={checked ? undefined : ''} data-testid={`service-model-${providerId}-${model.id}`}>
      {shown ? (
        <Checkbox checked={checked} disabled={only} label={t('modelServices.showModelFor', { model: model.id })} onChange={(next) => shown.onShown(model.id, next)} />
      ) : null}
      <div className={s.identity}>
        <div className={s.name}>
          <Tooltip content={model.id}><span className={s.modelId}>{model.id}</span></Tooltip>
          {isDefault ? <Badge variant="secondary" data-testid="service-model-default">{t('modelServices.isDefault')}</Badge> : null}
          {free ? <Badge variant="secondary" data-testid={`service-model-free-${model.id}`}>{t('providers.priceFree')}</Badge> : null}
        </div>
        {readings.length > 0 ? <div className={s.readings}>{readings.map((reading) => <span key={reading}>{reading}</span>)}</div> : null}
      </div>
      {levels.length > 1 ? (
        <Select
          className={s.thinking}
          value={configured ?? FALLBACK}
          disabled={pending}
          label={t('modelServices.thinkingFor', { model: model.id })}
          options={[
            { value: FALLBACK, label: t('modelServices.thinkingFallback', { level: t(LEVEL_LABEL[fallback]) }) },
            ...levels.map((level) => ({ value: level, label: t('modelServices.thinkingAt', { level: t(LEVEL_LABEL[level]) }) })),
          ]}
          onChange={(value) => onThinking(value === FALLBACK ? null : (value as ServiceThinkingLevel))}
        />
      ) : null}
      {shown ? (
        <MoreMenu label={t('settings.moreOf', { name: model.id })} testId={`service-model-more-${model.id}`}>
          {(close) => (
            <MenuItem icon={Star} disabled={isDefault} testId={`service-model-set-default-${model.id}`} onClick={() => (close(), shown.onDefault(model.id))}>
              {t('modelServices.setDefault')}
            </MenuItem>
          )}
        </MoreMenu>
      ) : null}
    </div>
  )
}
