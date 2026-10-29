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

/** 圆环的几何:与 --ctx-ring / --ctx-ring-w 是同一份事实(SVG 的 r 算不了 var())。 */
const RING_BOX = 18
const RING_R = 7
const RING_W = 2.6

/**
 * **「这条会话此刻在压缩吗」的订阅口。**
 *
 * 判据一个字都不在这里 —— 它在 `content/compact/marker.ts`(账本上最新一条压缩
 * 标记的 status)。这只 hook 做的只有一件:用 `useShallow` 把那份**扁平**读数
 * 变成可比的快照(三个原始值,一次订阅)。
 *
 * 问哪一条会话由调用方递进来(W5-c-3,与 `useMeterView` 同源):从前它读的是
 * 读数那条线上「开着哪一条」那一格,而路线 A 之后那格是一张引用账 —— 屏幕上
 * 可以有两块面板,「开着哪一条」不再是一句说得清的话。
 */
function useCompacting(sessionId: string): CompactingReadout {
  return useChatSourceOf(sessionId, useShallow(selectCompactingReadout))
}

/** agent 自报的用量(`usage_update`)。缺席 / 形不对 = null,读数回到本地估算。 */
export type AgentUsage = NonNullable<AcpSessionState['usage']>

function agentUsageOf(state: AcpSessionState | null): AgentUsage | null {
  const usage = state?.usage
  if (!usage) return null
  if (!Number.isFinite(usage.used) || usage.used < 0 || !Number.isFinite(usage.size) || usage.size <= 0) return null
  return usage
}

/**
 * **agent 自报的用量优先**(A2-c,§3.3「`usage_update` 投进 MeterCard」)。
 *
 * agent 会话里本地那份估算量的是 onething 这一侧看得见的 token,而上下文真正装着什么只有
 * agent 知道 —— 所以它报了,环与卡的「上下文」那一行就用它的数,并在卡上写明来源「agent 自报」;
 * 没报(非 agent 会话 / agent 不发 `usage_update`)就一个字不改,仍是本地估算。
 */
export function withAgentUsage(view: MeterView, usage: AgentUsage | null): MeterView {
  if (!usage) return view
  return { ...view, present: true, contextUsed: usage.used, contextMax: usage.size }
}

/**
 * context 圆环 + 悬停出来的读数明细卡。
 *
 * 两条设计裁定照搬:**裸数不许要人猜**(所以卡里每一行都带完整标签),
 * **money 不常显**(所以花费只在这张卡里,环上永远只有一圈)。
 *
 * D2 波一起数是真的(`data/meter-source.ts`),并且多了一条同级的裁定:
 * **拿不到的数是缺席,不是 0**。窗口不知道时环画成一串点(不是一圈空环 ——
 * 那与 0% 长得一样);卡上那些算不出来的行直接不出现。
 */
export function ContextRing({ onEnter, onLeave, onPress, pressed = false, ringRef }: {
  onEnter: () => void
  onLeave: () => void
  /**
   * 给了它,圆环是一颗钮:点一下把读数卡钉住(卡上多一颗「明细」,10-26)。不给 = 老样子,只是悬停出卡的把手。
   * 给不给由编排点问数据层(这台后端答不答得出明细),这一件不认识新旧。
   */
  onPress?: () => void
  /** 卡此刻钉着没有(`aria-expanded`)。 */
  pressed?: boolean
  ringRef?: Ref<HTMLButtonElement>
}) {
  const t = useT()
  /* 这块面板对着哪条会话 —— 由 `Composer` 下发(W5-c-2/3)。 */
  const sessionId = useComposerSessionId()
  const agentUsage = agentUsageOf(useAcpSessionState(sessionId))
  const view = withAgentUsage(useMeterView(sessionId), agentUsage)
  const compacting = useCompacting(sessionId)
  const { facts: quotaFacts } = useQuotaFacts(sessionId)
  const pct =
    view.contextUsed === null || view.contextMax === null
      ? null
      : percent(view.contextUsed, view.contextMax)
  /* 批 5 §8.4:圆环仍只画上下文;配额快用完(最紧的窗 ≥ 80% / 余额低于 ¥10·$2)
   * 只换**底圈**的颜色,悬停即见原因。判据在 `providers/quota.ts` 一处。 */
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
          /* 缺席态:底圈画成点线。有读数时给 undefined = 实线整圈。 */
          strokeDasharray={pct === null ? ringUnknownDash(RING_R) : undefined}
        />
        {pct !== null && (
          <circle
            /* 弧自己有一份皮肤:读数变化时 dasharray 滑过去(不再跳变),
             * 压缩中脉动。两条都在 `.ctxArc` / `[data-compacting] .ctxArc` 里。 */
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
    /* 结构件(裸钮三类判第③类):一圈读数,皮肤是这一行自己的;悬停 / 聚焦照旧出卡,点一下钉住。 */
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
      /* 压缩中:弧脉动(皮肤在 CSS 里,这里只说事实)。压完 / 失败这一格自己消失 ——
       * 判据是账本上那条 marker 的 status,不需要谁来「关掉」它。 */
      data-compacting={compacting.on ? '' : undefined}
      /* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex --
       * 刻意的。这个圆环是「悬停出读数明细」的那个把手,role="img" 说的是它**画的是什么**
       * (一圈用量),tabIndex=0 给的是**键盘用户同样的那一眼**(onFocus/onBlur 与
       * onMouseEnter/onMouseLeave 一一对应)。规则说非交互元素不该可 tab —— 一般对,
       * 但那正好会把键盘用户唯一的入口拆掉。不改成 role="button":它不执行任何动作,
       * 报成按钮是对读屏软件说谎。 */
      tabIndex={0}
      role="img"
      /* 读屏软件听见的也得是实话:不知道用量时说的是「未知」,不是「0%」;
       * 压缩中那一句也要说出来 —— 脉动是给眼睛看的,读屏软件得听见同一件事。 */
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

/** 卡上的一行。`dim` = 这一行说的是「不知道」,灰置。 */
interface MeterRow {
  key: string
  value: string
  ok?: boolean
  dim?: boolean
  /** React 键(同一个 `key` 标签出现多行时用,缺席 = 用 `key`)。 */
  id?: string
  /**
   * 整行一句话(配额那几行):§8.4 表里每一行本身就是一整句(「5 小时 已用 62% · 14:30 重置」),
   * 拆成「键 / 值」两格反而要在句子中间断开。
   */
  wide?: boolean
}

/**
 * 配额那几行(批 5 §8.4 表,逐格):
 *  - 订阅有窗口 → 一窗一行,只画有数的;
 *  - API 有余额 → 「余额 ¥123.45」;有余额也有窗口(Codex credits)→ 两种都出;
 *  - 服务商不支持 → 「本月已用 $4.12(本地估算)」(账本也答不上来就不出);
 *  - 取数失败 → **不出行**,由卡底那一行灰字说(见 `quotaFailureOf`);
 *  - 429 → 静默:不出行、也不出那行灰字(拍点 5);
 *  - 正在取 → 上次的值照画(这里拿到的就是上次的 facts)。
 */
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

/** 取数失败时卡底那一行灰字的原话(Tooltip 里给)。429 静默 = null;没失败 = null。 */
export function quotaFailureOf(facts: QuotaFacts | null): string | null {
  const quota = facts?.quota
  if (quota?.kind !== 'error' || quota.reason === 'rate-limited') return null
  return quota.message
}

/**
 * 六格事实 → 卡上的行。**算不出来的行不出现**,只有两种例外各出一行诚实的话:
 *  - 整份读数缺席(草稿态 / 两口都没答上话)→ 一行「还没有读数」;
 *  - 用量有、窗口不知道 → 上下文那行只写用量,并说明窗口未知。
 *
 * 压缩中多**一行**,排在最前面:它说的是「下面这些数马上要变」,
 * 是一件正在发生的事,不是第七格读数。不在压缩时这一行连同它的判据一起不存在
 * (`compacting` 缺省 = 没人问过压缩这件事,例如 `meterRowsOf` 的既有调用方)。
 */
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
        // k/N 只有多块压缩才有(后端单块不写 progress)—— 编一个「1 / 1」是撒谎。
        value: compacting.totalChunks > 0
          ? t('meter.compactingProgress', { chunk: compacting.chunk, total: compacting.totalChunks })
          : t('meter.compacting'),
      }]
    : []

  if (!view.present) {
    return [...compactRow, { key: t('meter.context'), value: t('meter.empty'), dim: true }, ...quotaRowsOf(quota ?? null, t)]
  }

  const rows: MeterRow[] = [...compactRow]

  /*
   * agent 自报的那一份排在最前,整行写明来源(A2-c):它与下面那几行本地账不是同一个人说的,
   * 混着写会让人以为「上下文 12k / 200k」是 onething 量出来的。自报了花费就跟一行,币种照它说的写。
   */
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

  // 配额插在「上下文」行之后(§8.4)。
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

  // 厂商报价与本地估算**并存**:报了才多这一行,永不替换上面那一行。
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

/** 卡上的几行与卡底那行灰字(悬停出来的卡与钉住的卡读同一份)。`open` = 卡此刻在屏上(那一眼问一次配额)。 */
function useMeterCard(open: boolean): { rows: MeterRow[]; failure: string | null } {
  const t = useT()
  /* 与环同一条会话(W5-c-3):卡是环悬停出来的那一张,分子分母必须同源。 */
  const sessionId = useComposerSessionId()
  const agentUsage = agentUsageOf(useAcpSessionState(sessionId))
  const view = withAgentUsage(useMeterView(sessionId), agentUsage)
  const { key: quotaKey, facts: quotaFacts } = useQuotaFacts(sessionId)
  const rows = meterRowsOf(view, t, useCompacting(sessionId), agentUsage, quotaFacts)
  const failure = quotaFailureOf(quotaFacts)

  /* 卡打开的那一眼问一次配额 —— 标脏而不是强制:后端 60 秒缓存说了算(§8.3)。 */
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

/**
 * **钉住的读数卡**(10-26):点读数环钉住,卡上多一颗「明细」(打开聊天右边的「上下文明细」抽屉)。它是一块附属浮层:
 * 不压遮罩,点外面就收(点环本身算在卡里 —— 环是它的主人,再点一下是收起而不是「先收再开」),Esc 收起,焦点进卡里那颗
 * 钮、收起时回到环上(响应链 `popover` 作用域白送)。悬停出来的那张卡在钉住时不画,两张不叠。
 */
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
          <Button size="sm" variant="outline" className={s.contextDetails} onClick={onDetails} data-testid="composer-context-details">
            {t('sessionContext.open')}
          </Button>
        </div>
      )}
    </FocusScope>
  )
}
