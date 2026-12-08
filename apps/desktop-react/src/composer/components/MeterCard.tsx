import { useShallow } from 'zustand/react/shallow'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import { useEffect, useRef } from 'react'
import type { Ref, RefObject } from 'react'
import { quotaQuery, useMeterView, useQuotaFacts } from '../../data/meter-source'
import { useComposerSessionId } from '../session-context'
import type { MeterView, QuotaFacts } from '../../data/meter-source'
import { Tooltip } from '../../ui/Tooltip'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFloatDismiss, useFloatOwner } from '../../ui/float'
import { FocusScope } from '../../focus/FocusScope'
import {
  quotaAmountText,
  quotaBalanceOf,
  quotaPercentText,
  quotaResetText,
  quotaWarns,
  quotaWindowName,
  quotaWindowsOf,
} from '../../providers/quota'
import { useChatSourceOf } from '../../data/chat-source'
import { selectCompactingReadout } from '../../content/compact/marker'
import type { CompactingReadout } from '../../content/compact/marker'
import { formatQuantity } from '../../format/quantity'
import { formatUsd, percent, ringDash, ringUnknownDash } from '../transitions'
import { useAcpSessionState } from '../../data/acp-session-state-source'
import type { AcpSessionState } from '@shared/contracts/acp'
import s from './Composer.module.css'

const RING_BOX = 18
const RING_R = 7
const RING_W = 2.6

function useCompacting(sessionId: string): CompactingReadout {
  return useChatSourceOf(sessionId, useShallow(selectCompactingReadout))
}

export type AgentUsage = NonNullable<AcpSessionState['usage']>

function agentUsageOf(state: AcpSessionState | null): AgentUsage | null {
  const usage = state?.usage
  if (!usage) return null
  if (!Number.isFinite(usage.used) || usage.used < 0 || !Number.isFinite(usage.size) || usage.size <= 0) return null
  return usage
}

export function withAgentUsage(view: MeterView, usage: AgentUsage | null): MeterView {
  if (!usage) return view
  return { ...view, present: true, contextUsed: usage.used, contextMax: usage.size }
}

export function ContextRing({ onEnter, onLeave, onPress, pressed = false, ringRef }: {
  onEnter: () => void
  onLeave: () => void
  onPress?: () => void
  pressed?: boolean
  ringRef?: Ref<HTMLButtonElement>
}) {
  const t = useT()
  const sessionId = useComposerSessionId()
  const agentUsage = agentUsageOf(useAcpSessionState(sessionId))
  const view = withAgentUsage(useMeterView(sessionId), agentUsage)
  const compacting = useCompacting(sessionId)
  const { facts: quotaFacts } = useQuotaFacts(sessionId)
  const pct =
    view.contextUsed === null || view.contextMax === null
      ? null
      : percent(view.contextUsed, view.contextMax)
  const quotaWarn = quotaWarns(quotaFacts?.quota)

  const label = compacting.on
    ? pct === null
      ? t('composer.contextUnknownCompacting')
      : t('composer.contextCompacting')
    : pct === null
      ? t('composer.contextUnknown')
      : t('composer.context')
  const svg = (
      <svg
        width={RING_BOX}
        height={RING_BOX}
        viewBox={`0 0 ${RING_BOX} ${RING_BOX}`}
        style={{ transform: 'rotate(-90deg)' }}
        aria-hidden="true"
      >
        <circle
          cx={RING_BOX / 2}
          cy={RING_BOX / 2}
          r={RING_R}
          fill="none"
          className={s.ctxTrack}
          stroke="var(--line-1)"
          strokeWidth={RING_W}
          strokeDasharray={pct === null ? ringUnknownDash(RING_R) : undefined}
        />
        {pct !== null && (
          <circle
            className={s.ctxArc}
            cx={RING_BOX / 2}
            cy={RING_BOX / 2}
            r={RING_R}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={RING_W}
            strokeLinecap="round"
            strokeDasharray={ringDash(pct, RING_R)}
          />
        )}
      </svg>
  )

  if (onPress) {
    return (
      <ButtonBase
        ref={ringRef}
        className={`${s.ctxRing} ${s.ctxRingButton}`}
        data-quota-warn={quotaWarn ? '' : undefined}
        data-compacting={compacting.on ? '' : undefined}
        aria-label={label}
        aria-expanded={pressed}
        aria-haspopup="dialog"
        data-testid="composer-context-ring"
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        onFocus={onEnter}
        onBlur={onLeave}
        onClick={onPress}
      >
        {svg}
      </ButtonBase>
    )
  }

  return (
    <span
      className={s.ctxRing}
      data-quota-warn={quotaWarn ? '' : undefined}
      data-compacting={compacting.on ? '' : undefined}
      /* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex --
       * 刻意的。这个圆环是「悬停出读数明细」的那个把手,role="img" 说的是它**画的是什么**
       * (一圈用量),tabIndex=0 给的是**键盘用户同样的那一眼**(onFocus/onBlur 与
       * onMouseEnter/onMouseLeave 一一对应)。规则说非交互元素不该可 tab —— 一般对,
       * 但那正好会把键盘用户唯一的入口拆掉。不改成 role="button":它不执行任何动作,
       * 报成按钮是对读屏软件说谎。 */
      tabIndex={0}
      role="img"
      aria-label={label}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
    >
      {svg}
    </span>
  )
}

interface MeterRow {
  key: string
  value: string
  ok?: boolean
  dim?: boolean
  id?: string
  wide?: boolean
}

export function quotaRowsOf(facts: QuotaFacts | null, t: TFn, now: number = Date.now()): MeterRow[] {
  if (!facts) return []
  const { quota } = facts
  if (quota.kind === 'unsupported') {
    return facts.localMonthUsd === null
      ? []
      : [{ key: t('meter.month'), id: 'quota:month', wide: true, value: t('meter.quotaLocalMonth', { amount: `$${formatUsd(facts.localMonthUsd)}` }) }]
  }
  const rows: MeterRow[] = quotaWindowsOf(quota).map((window) => {
    const label = quotaWindowName(t, window)
    const pct = quotaPercentText(window)
    return {
      key: t('meter.quota'),
      id: `quota:${window.id}`,
      wide: true,
      value: window.resetsAt !== undefined
        ? t('meter.quotaWindow', { label, pct, reset: quotaResetText(t, window.resetsAt, now) })
        : t('meter.quotaWindowNoReset', { label, pct }),
    }
  })
  const balance = quotaBalanceOf(quota)
  if (balance) {
    rows.push({ key: t('meter.balance'), id: 'quota:balance', wide: true, value: t('meter.quotaBalance', { amount: quotaAmountText(t, balance) }) })
  }
  return rows
}

export function quotaFailureOf(facts: QuotaFacts | null): string | null {
  const quota = facts?.quota
  if (quota?.kind !== 'error' || quota.reason === 'rate-limited') return null
  return quota.message
}

export function meterRowsOf(
  view: MeterView,
  t: TFn,
  compacting?: CompactingReadout,
  agentUsage?: AgentUsage | null,
  quota?: QuotaFacts | null,
): MeterRow[] {
  const compactRow: MeterRow[] = compacting?.on
    ? [{
        key: t('meter.compact'),
        value: compacting.totalChunks > 0
          ? t('meter.compactingProgress', { chunk: compacting.chunk, total: compacting.totalChunks })
          : t('meter.compacting'),
      }]
    : []

  if (!view.present) {
    return [...compactRow, { key: t('meter.context'), value: t('meter.empty'), dim: true }, ...quotaRowsOf(quota ?? null, t)]
  }

  const rows: MeterRow[] = [...compactRow]

  if (agentUsage) {
    rows.push({
      key: t('meter.contextAgent'),
      value: t('meter.contextValue', {
        used: formatQuantity(agentUsage.used),
        max: formatQuantity(agentUsage.size),
        pct: percent(agentUsage.used, agentUsage.size) ?? 0,
      }),
    })
    if (agentUsage.cost && Number.isFinite(agentUsage.cost.amount)) {
      rows.push({
        key: t('meter.costAgent'),
        value: t('meter.costAgentValue', {
          amount: agentUsage.cost.amount.toFixed(agentUsage.cost.amount < 1 ? 4 : 2),
          currency: agentUsage.cost.currency,
        }),
      })
    }
  }

  if (view.contextUsed !== null && !agentUsage) {
    const pct = view.contextMax === null ? null : percent(view.contextUsed, view.contextMax)
    rows.push(
      pct === null
        ? {
            key: t('meter.context'),
            value: t('meter.contextNoWindow', { used: formatQuantity(view.contextUsed) }),
            dim: true,
          }
        : {
            key: t('meter.context'),
            value: t('meter.contextValue', {
              used: formatQuantity(view.contextUsed),
              max: formatQuantity(view.contextMax ?? 0),
              pct,
            }),
          },
    )
  }

  rows.push(...quotaRowsOf(quota ?? null, t))

  if (view.tokensIn !== null || view.tokensOut !== null) {
    rows.push({
      key: t('meter.tokens'),
      value: t('meter.tokensValue', {
        sent: formatQuantity(view.tokensIn ?? 0),
        received: formatQuantity(view.tokensOut ?? 0),
      }),
    })
  }

  if (view.costUsd !== null) {
    rows.push({ key: t('meter.cost'), value: t('meter.costValue', { cost: formatUsd(view.costUsd) }) })
  }

  if (view.providerCostUsd !== null) {
    rows.push({
      key: t('meter.costProvider'),
      value: t('meter.costValue', { cost: formatUsd(view.providerCostUsd) }),
    })
  }

  if (view.cacheHitPct !== null) {
    rows.push({
      key: t('meter.cache'),
      value: t('meter.cacheValue', { pct: view.cacheHitPct }),
      ok: true,
    })
  }

  return rows
}

function useMeterCard(open: boolean): { rows: MeterRow[]; failure: string | null } {
  const t = useT()
  const sessionId = useComposerSessionId()
  const agentUsage = agentUsageOf(useAcpSessionState(sessionId))
  const view = withAgentUsage(useMeterView(sessionId), agentUsage)
  const { key: quotaKey, facts: quotaFacts } = useQuotaFacts(sessionId)
  const rows = meterRowsOf(view, t, useCompacting(sessionId), agentUsage, quotaFacts)
  const failure = quotaFailureOf(quotaFacts)

  useEffect(() => {
    if (open && quotaKey) quotaQuery.get(quotaKey).invalidate()
  }, [open, quotaKey])

  return { rows, failure }
}

function MeterRows({ rows, failure }: { rows: MeterRow[]; failure: string | null }) {
  const t = useT()
  return (
    <>
      {rows.map((r) =>
        r.wide ? (
          <div key={r.id ?? r.key} className={s.meterRow}>
            <span className={s.meterVal}>{r.value}</span>
          </div>
        ) : (
          <div key={r.id ?? r.key} className={s.meterRow}>
            <span className={s.meterKey}>{r.key}</span>
            <span
              className={
                r.dim
                  ? `${s.meterVal} ${s.meterDim}`
                  : r.ok
                    ? `${s.meterVal} ${s.meterOk}`
                    : s.meterVal
              }
            >
              {r.value}
            </span>
          </div>
        ),
      )}
      {failure !== null && (
        <Tooltip content={failure}>
          <span className={s.quotaFoot}>{t('meter.quotaFailed')}</span>
        </Tooltip>
      )}
    </>
  )
}

export function MeterCard({ open }: { open: boolean }) {
  const card = useMeterCard(open)
  return (
    <div className={open ? `${s.meterCard} ${s.meterOn}` : s.meterCard}>
      <MeterRows rows={card.rows} failure={card.failure} />
    </div>
  )
}

export function MeterPop({ ringRef, onClose, onDetails }: {
  ringRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onDetails: () => void
}) {
  const t = useT()
  const card = useMeterCard(true)
  const ref = useRef<HTMLDivElement>(null)
  useFloatDismiss(ref, onClose)
  useFloatOwner(ringRef, ref)
  return (
    <FocusScope
      scope="popover"
      rootRef={ref}
      activateOnMount
      restingTarget={() => ref.current?.querySelector<HTMLElement>('[data-testid="composer-context-details"]') ?? null}
      onEscape={() => {
        onClose()
        return true
      }}
    >
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={`${s.meterCard} ${s.meterOn}`}
          role="dialog"
          aria-label={t('composer.context')}
          tabIndex={-1}
          data-testid="composer-context-card"
        >
          <MeterRows rows={card.rows} failure={card.failure} />
          <Button size="sm" variant="ghost" className={s.contextDetails} onClick={onDetails} data-testid="composer-context-details">
            {t('sessionContext.open')}
          </Button>
        </div>
      )}
    </FocusScope>
  )
}
