import { useMemo, useState } from 'react'
import { ChevronRight, Search } from '../../components/icons'
import { Checkbox } from '../../ui/Checkbox'
import { Input } from '../../ui/Input'
import { RowEmpty } from '../../ui/RowGroup'
import { Select } from '../../ui/Select'
import { Tooltip } from '../../ui/Tooltip'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { useT } from '../../i18n'
import type { MessageKey, TFn } from '../../i18n'
import type { ProviderBilling, ServiceModel, ServiceThinkingLevel } from '../../data/provider-settings'
import { ModelDetails } from './ModelDetails'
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

function traitsOf(t: TFn, { reads, tools, draws }: ServiceModel): readonly string[] {
  return [
    ...(tools ? [] : [t('modelServices.noTools')]),
    ...(draws ? [t('modelServices.makesImages')] : []),
    ...(reads.image ? [t('modelServices.vision')] : []),
  ]
}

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
  first,
  pendingOf,
  onThinking,
  note,
}: {
  providerId: string
  models: readonly ServiceModel[]
  billing: ProviderBilling
  shown?: ShownModelsControl
  first: (modelId: string) => boolean
  pendingOf: (modelId: string) => boolean
  onThinking: (modelId: string, level: ServiceThinkingLevel | null) => void
  note?: string
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const checked = useMemo(() => new Set(shown?.models), [shown?.models])
  const rows = useMemo(() => {
    const wanted = query.trim().toLowerCase()
    const matching = models.filter((model) => model.id.toLowerCase().includes(wanted))
    return [...matching.filter((model) => first(model.id)), ...matching.filter((model) => !first(model.id))]
  }, [models, query, first])
  const title = t('modelServices.modelsTitle')
  return (
    <section aria-label={title} data-testid={`service-models-${providerId}`}>
      <div className={s.head}>
        <h3 className={s.title}>{title}</h3>
        {models.length >= SEARCH_FROM ? (
          <Input
            type="search"
            size="sm"
            variant="bare"
            className={s.search}
            value={query}
            onValueChange={setQuery}
            prefix={<Search strokeWidth={1.75} />}
            placeholder={t('modelServices.modelSearch')}
            aria-label={t('modelServices.modelSearch')}
            data-testid={`service-models-search-${providerId}`}
          />
        ) : null}
      </div>
      {note ? <p className={s.note} role="status">{note}</p> : null}
      {rows.length === 0 ? <RowEmpty>{t(models.length === 0 ? 'providers.catalogEmpty' : 'modelServices.modelSearchEmpty')}</RowEmpty> : null}
      {rows.map((model) => (
        <ModelRow
          key={model.id}
          providerId={providerId}
          model={model}
          billing={billing}
          {...(shown ? { shown, checked: checked.has(model.id), only: checked.has(model.id) && checked.size === 1 } : { checked: true, only: false })}
          open={open === model.id}
          onToggle={() => setOpen(open === model.id ? null : model.id)}
          pending={pendingOf(model.id)}
          onThinking={(level) => onThinking(model.id, level)}
        />
      ))}
    </section>
  )
}

function ModelName({ id }: { id: string }) {
  const at = id.lastIndexOf('/') + 1
  return (
    <Tooltip content={id}>
      <span className={s.modelId}>{at > 0 ? <span className={s.maker}>{id.slice(0, at)}</span> : null}{id.slice(at)}</span>
    </Tooltip>
  )
}

function ModelRow({
  providerId,
  model,
  billing,
  shown,
  checked,
  only,
  open,
  onToggle,
  pending,
  onThinking,
}: {
  providerId: string
  model: ServiceModel
  billing: ProviderBilling
  shown?: ShownModelsControl
  checked: boolean
  only: boolean
  open: boolean
  onToggle: () => void
  pending: boolean
  onThinking: (level: ServiceThinkingLevel | null) => void
}) {
  const t = useT()
  const { levels, configured, fallback } = model.thinking
  const isDefault = shown?.defaultModel === model.id
  return (
    <div className={s.item} data-open={open ? '' : undefined}>
      <div className={s.model} data-off={checked ? undefined : ''} data-testid={`service-model-${providerId}-${model.id}`}>
        {shown ? <span className={s.check}><Checkbox checked={checked} disabled={only} label={t('modelServices.showModelFor', { model: model.id })} onChange={(next) => shown.onShown(model.id, next)} /></span> : null}
        <ButtonBase className={s.open} aria-expanded={open} data-focus-ring="" data-testid={`service-model-details-${model.id}`} onClick={onToggle}>
          <ModelName id={model.id} />
        </ButtonBase>
        {isDefault ? <span className={s.default} data-testid="service-model-default">{t('modelServices.isDefault')}</span>
          : shown ? <Button variant="link" size="xs" className={s.setDefault} data-testid={`service-model-set-default-${model.id}`} onClick={() => shown.onDefault(model.id)}>{t('modelServices.setDefault')}</Button> : null}
        <span className={s.traits}>{traitsOf(t, model).join(' · ')}</span>
        <ChevronRight className={s.chevron} strokeWidth={1.75} aria-hidden="true" />
      </div>
      {open ? (
        <ModelDetails
          model={model}
          billing={billing}
          thinking={levels.length > 1 ? (
            <Select
              variant="inline"
              size="xs"
              value={configured ?? FALLBACK}
              aria-busy={pending || undefined}
              label={t('modelServices.thinkingFor', { model: model.id })}
              valueText={t(LEVEL_LABEL[configured ?? fallback])}
              options={[
                { options: [{ value: FALLBACK, label: `${t('modelServices.isDefault')} · ${t(LEVEL_LABEL[fallback])}` }] },
                { options: levels.map((level) => ({ value: level, label: t(LEVEL_LABEL[level]) })) },
              ]}
              onChange={(value) => onThinking(value === FALLBACK ? null : (value as ServiceThinkingLevel))}
            />
          ) : null}
        />
      ) : null}
    </div>
  )
}
