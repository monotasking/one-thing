import type { CSSProperties, ReactNode } from 'react'
import type { ProviderBilling, ServiceModel, ServicePrice, ServiceTokenPrice } from '../../data/provider-settings'
import { isFreePrice } from '../../data/models-view'
import { formatQuantity } from '../../format/quantity'
import { useT, type MessageKey } from '../../i18n'
import { formatPrice } from '../projection'
import s from './ModelDetails.module.css'

const KINDS: readonly (readonly [keyof ServiceTokenPrice, MessageKey])[] = [
  ['input', 'modelServices.priceInput'],
  ['cacheRead', 'modelServices.priceCacheHit'],
  ['cacheWrite', 'modelServices.priceCacheWrite'],
  ['output', 'modelServices.priceOutput'],
]
const MIN_COLUMNS = 4

const kindsOf = (price: ServicePrice | null) => KINDS.filter(([kind]) => price?.[kind] !== undefined)

export function ModelDetails({ model, billing, thinking }: { model: ServiceModel; billing: ProviderBilling; thinking: ReactNode }) {
  const t = useT()
  const { reads, tools, draws } = model
  const abilities = [
    ...(reads.image ? [t('modelServices.readsImages')] : []),
    ...(reads.document ? [t('modelServices.readsPdf')] : []),
    ...(draws ? [t('modelServices.makesImages')] : []),
    ...(tools ? [t('modelServices.usesTools')] : []),
  ]
  const columns = Math.max(MIN_COLUMNS, kindsOf(model.price).length + 1)
  return (
    <div className={s.details} style={{ '--cols': columns } as CSSProperties} data-testid={`service-model-sheet-${model.id}`}>
      <dl className={s.facts}>
        {model.contextWindow === null ? null : <Fact name={t('modelServices.contextWindow')}>{formatQuantity(model.contextWindow)}</Fact>}
        {model.maxOutput === null ? null : <Fact name={t('modelServices.maxOutput')}>{formatQuantity(model.maxOutput)}</Fact>}
        {thinking ? <Fact name={t('modelServices.thinking')}>{thinking}</Fact> : null}
        <Fact name={t('modelServices.abilities')}><span className={s.can}>{abilities.length > 0 ? abilities.join(t('modelServices.listJoin')) : t('modelServices.textOnly')}</span></Fact>
      </dl>
      {billing === 'metered' ? <Prices price={model.price} /> : null}
    </div>
  )
}

function Prices({ price }: { price: ServicePrice | null }) {
  const t = useT()
  if (price === null || isFreePrice(price)) return <p className={s.unit}>{t(price === null ? 'modelServices.priceUnknown' : 'providers.priceFree')}</p>
  const kinds = kindsOf(price)
  const steps = price.longContext ?? []
  const [firstStep] = steps
  return (
    <table className={s.prices}>
      <thead>
        <tr>
          <th scope="col">{t(firstStep ? 'modelServices.pricePerMillion' : 'modelServices.price')}</th>
          {kinds.map(([kind, name]) => <th key={kind} scope="col">{t(name)}</th>)}
        </tr>
      </thead>
      <tbody>
        <PriceRow name={firstStep ? t('modelServices.priceUpTo', { tokens: formatQuantity(firstStep.aboveInputTokens) }) : t('modelServices.pricePerMillion')} price={price} kinds={kinds} />
        {steps.map((step) => (
          <PriceRow key={step.aboveInputTokens} name={t('modelServices.priceOver', { tokens: formatQuantity(step.aboveInputTokens) })} price={step} kinds={kinds} />
        ))}
      </tbody>
    </table>
  )
}

function PriceRow({ name, price, kinds }: { name: string; price: ServiceTokenPrice; kinds: typeof KINDS }) {
  return (
    <tr>
      <th scope="row">{name}</th>
      {kinds.map(([kind]) => {
        const amount = price[kind]
        return <td key={kind}>{amount === undefined ? '' : formatPrice(amount)}</td>
      })}
    </tr>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div className={s.fact}><dt>{name}</dt><dd>{children}</dd></div>
}
