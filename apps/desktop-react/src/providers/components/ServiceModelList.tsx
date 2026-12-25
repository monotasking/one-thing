import { useMemo, useState } from 'react'
import { Search } from '../../components/icons'
import { AsyncButton } from '../../ui/AsyncButton'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Input } from '../../ui/Input'
import { frozenFlagOf, useFrozenFlags } from '../../ui/list-placement'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Card } from '../../ui/Card'
import { Select } from '../../ui/Select'
import { StatusDot } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { formatQuantity } from '../../format/quantity'
import { formatPrice } from '../projection'
import { isFreePrice } from '../../data/models-view'
import type { AsyncSource } from '../../data/kernel'
import type { ProviderBilling, ServiceModel, ServiceThinkingLevel } from '../../data/provider-settings'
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
    <Card
      title={t('providers.colModel')}
      note={note}
      notePlacement="below"
      {...(help ? { help } : {})}
      actions={
        refresh ? (
          <AsyncButton
            size="sm"
            variant="ghost"
            action={refresh.action}
            pendingKey={refresh.pendingKey}
            pendingLabel={t('modelServices.listRefreshPending')}
            aria-label={refresh.label}
            onClick={refresh.onRefresh}
            data-testid={`service-models-refresh-${providerId}`}
          >
            {t('modelServices.listRefresh')}
          </AsyncButton>
        ) : undefined
      }
      data-testid={`service-models-${providerId}`}
    >
      {models.length === 0 ? (
        <p className={s.empty}>{t('providers.catalogEmpty')}</p>
      ) : (
        <>
        {models.length >= SEARCH_FROM && (
          <Input
            size="sm"
            type="search"
            value={query}
            onValueChange={setQuery}
            prefix={<Search strokeWidth={2} />}
            placeholder={t('modelServices.modelSearch')}
            aria-label={t('modelServices.modelSearch')}
            data-testid={`service-models-search-${providerId}`}
          />
        )}
        {rows.length === 0 && <p className={s.empty}>{t('modelServices.modelSearchEmpty')}</p>}
        <ItemGroup>
          {rows.map((model) => {
            const on = checked.has(model.id)
            const levels = model.thinking.levels
            const zero = model.price !== null && isFreePrice(model.price)
            const free = zero && billing === 'metered'
            const readings = [
              `${t('providers.colCtx')} ${model.contextWindow === null ? t('providers.unknownValue') : formatQuantity(model.contextWindow)}`,
              `${t('providers.colOut')} ${model.maxOutput === null ? t('providers.unknownValue') : formatQuantity(model.maxOutput)}`,
              billing === 'plan' ? t('providers.priceIncluded') : free ? '' : model.price === null || zero ? t('providers.unknownValue') : `${formatPrice(model.price.input)} / ${formatPrice(model.price.output)}`,
            ].filter(Boolean).join(' · ')
            return (
              <Item key={model.id} variant="outline" size="sm" data-testid={`service-model-${providerId}-${model.id}`}>
                {shown && (
                  <Checkbox
                    checked={on}
                    disabled={on && checked.size === 1}
                    label={t('modelServices.showModelFor', { model: model.id })}
                    onChange={(next) => shown.onShown(model.id, next)}
                  />
                )}
                <ItemContent className={s.identity}>
                  <ItemTitle>
                    <Tooltip content={model.id}>
                      <span className={s.modelId}>{model.id}</span>
                    </Tooltip>
                    {free && <Badge variant="secondary" data-testid={`service-model-free-${model.id}`}>{t('providers.priceFree')}</Badge>}
                  </ItemTitle>
                  <ItemDescription className={s.readings}>{readings}</ItemDescription>
                </ItemContent>
                <ItemActions className={s.trail}>
                  {levels.length > 1 && (
                    <Select
                      size="sm"
                      value={model.thinking.configured ?? FALLBACK}
                      disabled={pendingOf(model.id)}
                      label={t('modelServices.thinkingFor', { model: model.id })}
                      options={[
                        { value: FALLBACK, label: t('modelServices.thinkingFallback', { level: t(LEVEL_LABEL[model.thinking.fallback]) }) },
                        ...levels.map((level) => ({ value: level, label: t(LEVEL_LABEL[level]) })),
                      ]}
                      onChange={(value) => onThinking(model.id, value === FALLBACK ? null : (value as ServiceThinkingLevel))}
                    />
                  )}
                  {shown && (shown.defaultModel === model.id ? (
                    <span className={s.chosen} data-testid="service-model-default">
                      <StatusDot tone="ok" size="sm" />
                      {t('modelServices.isDefault')}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => shown.onDefault(model.id)}
                      aria-label={t('modelServices.setDefaultFor', { model: model.id })}
                      data-testid={`service-model-set-default-${model.id}`}
                    >
                      {t('modelServices.setDefault')}
                    </Button>
                  ))}
                </ItemActions>
              </Item>
            )
          })}
        </ItemGroup>
        </>
      )}
    </Card>
  )
}
