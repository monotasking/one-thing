import { useEffect, useMemo } from 'react'
import { useStore } from 'zustand'
import { SettingsBlock } from '../../content/settings/SettingsPage'
import { useQuery } from '../../data/kernel'
import type { ProviderSettingsBackend, ServiceBalance, ServiceLimit, ServiceProvider } from '../../data/provider-settings'
import { useT } from '../../i18n'
import { openExternal } from '../../platform/open-external'
import { Button } from '../../ui/Button'
import { Meter } from '../../ui/Meter'
import { Row, RowGroup } from '../../ui/RowGroup'
import { StatusDot } from '../../ui/StatusDot'
import { balanceFailureText, LIMIT_NAMES, moneyText, usageKeysOf } from '../model-services'
import { quotaResetText } from '../quota'
import s from './ServiceDetail.module.css'

export function ServiceUsage({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
  const t = useT()
  const credentials = useQuery(backend.credentials.get(spaceId)).data
  const { current, all } = useMemo(() => usageKeysOf(member, credentials ?? []), [member, credentials])
  const wanted = all.join(' ')
  const reading = useStore(backend.live, (live) => (current === null ? undefined : live.balances[current]))
  useEffect(() => {
    for (const id of wanted.split(' ').filter(Boolean)) void backend.checkBalance(spaceId, id)
  }, [backend, spaceId, wanted])
  const checking = useStore(backend.live, (live) => current !== null && live.checking[current] === true)
  if (!reading && !checking) return null
  const subject = t(member.billing === 'plan' ? 'modelServices.limits' : 'modelServices.balance')
  return (
    <SettingsBlock title={t('modelServices.usage')} testId={`service-usage-${member.id}`}>
      <RowGroup layout="form">
        {!reading ? (
          <Row label={subject}><span className={s.hint}>{t('modelServices.refreshing')}</span></Row>
        ) : reading.state === 'failed' ? (
          <Row label={subject}><span className={s.hint}>{balanceFailureText(t, reading)}</span></Row>
        ) : (
          <>
            {reading.limits.map((limit) => <LimitRow key={limit.window} limit={limit} />)}
            {reading.items.length > 0 ? <BalanceRow reading={reading} /> : null}
          </>
        )}
      </RowGroup>
    </SettingsBlock>
  )
}

function LimitRow({ limit }: { limit: ServiceLimit }) {
  const t = useT()
  const name = t(LIMIT_NAMES[limit.window])
  const percent = Math.round(limit.percent)
  return (
    <Row label={name} data-testid={`service-limit-${limit.window}`}>
      <div className={s.limit}>
        <Meter value={limit.percent} max={100} tone={limit.percent >= 100 ? 'warn' : 'accent'} label={name} valueText={t('modelServices.limitUsed', { percent })} />
        <span className={s.percent}>{percent}%</span>
        <span className={s.reset}>{limit.resetsAt === null ? null : t('modelServices.limitResets', { when: quotaResetText(t, limit.resetsAt) })}</span>
      </div>
    </Row>
  )
}

function BalanceRow({ reading }: { reading: Extract<ServiceBalance, { state: 'ok' }> }) {
  const t = useT()
  const { topUpUrl } = reading
  return (
    <Row label={t('modelServices.balance')} data-testid="service-balance">
      <span className={s.value}>{reading.items.map(moneyText).join(' · ')}</span>
      {reading.available ? null : (
        <span className={s.fact}>
          <StatusDot tone="warn" label={t('modelServices.balanceLow')} />
          {topUpUrl ? <Button variant="link" size="xs" className={s.topUp} data-testid="service-top-up" onClick={() => void openExternal(topUpUrl)}>{t('modelServices.topUp')}</Button> : null}
        </span>
      )}
    </Row>
  )
}
