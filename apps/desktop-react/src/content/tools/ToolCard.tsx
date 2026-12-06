import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { CARD_FLIP_MS, currentMotionTier } from '../../components/motion'
import { useLiveClock } from '../../components/useLiveClock'
import { resolveIcon } from '../../components/icons'
import { formatDuration } from '../../format/quantity'
import { plural, useT, type MessageKey, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFlipHeight } from '../../ui/flip-height'
import { Tooltip } from '../../ui/Tooltip'
import type { BlockCtx } from '../blocks/registry'
import { useGeometryReport } from '../geometry-report'
import type {
  ToolCardEntry,
  ToolCardHead,
  ToolCardModel,
  ToolOutcomeModel,
  ToolRowModel,
  ToolStepModel,
} from '../model/segments'
import {
  isBusyRevealed,
  isLiveStep,
  pickSlotIndex,
  progressSummary,
  silentMsOf,
  stallLevel,
  stallSeconds,
  stepProgress,
  stepStartedAt,
  type StallLevel,
  type ToolProgress,
} from './card'
import { cardHeights } from './card-heights'
import { PermissionSlot } from '../permission/PermissionSlot'
import { PermissionWatch } from '../permission/PermissionWatch'
import { ToolDrawer } from './ToolDrawer'
import { resolveToolPresenter } from './presenter'
import { toolOutputText, toolResultReference } from './result'
import { ToolStepFoot } from './ToolStepFoot'
import { EXPANDABLE_STATUSES, toolStatusLabel, toolTone, type ToolTone } from './status'
import s from './ToolCard.module.css'
// 路径形提示由 presenter 自述,这一侧只读表(09-13)。
import { renderTitleTip } from '../title-tip'
import { useHomeDir } from '../../data/home-dir'

/**
 * 工具卡 —— **一张卡装一列步**(§6.1「一件事一张脸」)。
 *
 * 一次调用是一步的卡,连续多次调用是多步的卡:**同一个组件、同一张壳**,
 * 没有第二种画法。从前的 `ToolGroup`(收起时一句「执行了 7 步」的计数句)与
 * `ToolRow`(单发那张卡)合成了这一件;计数句退役 —— 头行画的是**这几步本身**。
 *
 * ── 流中态稳定性纪律(§6.5 九条)在这个文件里的落点 ─────────────────────
 *
 *  1. **行不重挂**:每一步的行 key = `callId`,而且**永远挂在树上** —— 收起态
 *     只画活槽位那一行,靠的是 `hidden` 属性,不是把别的行卸载。从第一个参数
 *     delta 到收场,那一行是同一个 DOM 节点;流中态的每一次变化只改文本与
 *     `data-*`。(**2026-09-22 起没有例外**:从前「参数收齐 → 开始执行」那一下会把
 *     不能展开的 `div` 换成能展开的 `button`,那是一次真重挂,被 R 线 F1 判掉 ——
 *     行永远是 `ButtonBase`,不能展开时挂 `aria-disabled` + `tabIndex={-1}`。)
 *  2. **几何锁定**:行高有地板、摘要单行截断、耗时定宽 tabular-nums 右对齐 ——
 *     全在 `ToolCard.module.css`,这里一个像素都不写。
 *  3. **节拍**:一张卡**一只**时钟(`useLiveClock`),10Hz,只在有活步时起;
 *     收场了的行拿到的 `now` 恒为 0,于是它们的 `memo` 一次都不再算。
 *  4. **换挡只有三处**改结构(参数收齐 / 开始执行 / 收场),而且**一处都不换元素**。
 *  6. **活槽位常驻且只进不退**:`pickSlotIndex` —— 卡不在步与步之间缩回只剩头行,
 *     也不在换步那一拍把上一行放回来再藏掉(F1 的病 2)。
 *  7. **快步骤不闪**:`isBusyRevealed` —— 250ms 内收场的步不露 busy 形。它管的是
 *     **看不看得见**;「淡入」由行自己的进场闩 + `@starting-style` 管(F1 的病 1)。
 *  8. **结构变化走 FLIP**:`useFlipHeight`,180ms,动效档 none 直切。
 *  9. **读数定宽**:同第 2 条;头行那一叠图标只在**工具种类**集合变化时才换
 *     (`head.icons` 由种类推导,种类没变它逐字相同,React 不动那几个节点)。
 *
 * ── 病历:切会话点击同步 908ms,715ms 全在这一只卡的 FLIP 里(2026-09-10)──
 *
 * 真会话(388 条消息、场上 916 张工具卡)在停靠池命中那条路上复现:切过去的
 * 那一下 click 同步 908ms,CPU 自调 715ms 落在 `useFlipHeight` 的 layout effect。
 * 病不在 FLIP 本身 —— 是**它无条件先读一次 `el.offsetHeight` 再判要不要做**。
 *
 * 切会话是整片叶卸载重挂,916 张卡在**同一次提交**里挂上来,每张都在 React 刚
 * 改完 DOM 之后逼浏览器把 27 万像素的文档全量排一次版:微基准 0.34–0.41ms/张
 * × 916 = 315–372ms 纯排版;而布局干净时同样这 916 次读只要 0.8–1.5ms。
 * 「读一个几何属性」这件事本身不要钱,**在脏布局上读**才要 ——
 * 一次读 + 一次改 + 再一次读,就是一次强制同步排版(layout thrashing)。
 *
 * 所以判据挪到读之前,而且**首帧一次都不许同步量**:首帧压根没有「改前」,
 * 那一次读量到的高只是**下一次**的起点,晚一帧拿到与当场拿到完全等价。
 * 第一版把它排进了 `requestAnimationFrame`(f13a9411)。
 *
 * ── 第三轮 profile:rAF 只是换了一栏记账,那 700ms 一点没少(2026-09-10)──
 *
 * 同一条路再量:click 的同步窗口确实从 908ms 掉到 215ms,**而同一次点击的长
 * 动画帧是 prod 1041ms / dev 1600–2250ms**,其中 916 张卡在那只 rAF 回调里各读
 * 一次 `offsetHeight` = prod 770ms / dev 750–990ms,占那一帧的 74%。
 * rAF 回调与排版在**同一帧**里 —— 挪出 click 那一栏不等于活少了,用户看到的
 * 仍然是一次一秒多的卡死(第 5 轴「交互预算」判的是长帧,不是同步 JS)。
 *
 * 而且它把上一批省下的钱又花了回去:消息行挂着 `content-visibility: auto`,
 * 没进过视口的行浏览器本来跳过排版;**逐卡读一个几何属性把它们当场逼了回来**。
 * A/B:摘掉这一发基线读,长帧 1589 → 961ms;关掉 `content-visibility` 反而
 * 826 → 1514ms —— 它是药不是病。
 *
 * **修法:尺寸由浏览器报,不由我们问。** 「改前」那一格改由**全壳共享的一只
 * `ResizeObserver`** 记账(`card-heights.ts`):RO 回调跑在排版**之后**,交出来
 * 的数是刚算完的,读它不逼任何人重排,916 张卡攒成一次回调。挂载那一次因此
 * 一个几何属性都不读;账上没数就直切,不做过渡。
 *
 * **rAF 那条理由错在哪**:当初说「RO 在尺寸没变时一声不吭,而我们不变也得有个
 * 数」—— 但 RO 规范保证 `observe()` 之后**必派一次初始回调**,那一次给的正是
 * 「此刻多高」。所需的那个数本来就在,只是当初没去接。
 */
export const ToolCard = memo(function ToolCard({
  card,
  ctx,
  settled = !card.running,
  expandAggregates = false,
  flipHeight = true,
}: {
  card: ToolCardModel
  ctx: BlockCtx
  settled?: boolean
  /** working group 展开时直接摊开逐条调用，不再先折成 `bash ×4`。 */
  expandAggregates?: boolean
  /** 高度过渡；working group 里按样例直切。 */
  flipHeight?: boolean
}) {
  const t = useT()
  /*
   * **开与合走同一个口**(G 线 P2-b,`content/geometry-report.ts`)。从前这里只有
   * `useNoteUserExpand()` —— 整卡开合 / 聚合行开合 / 抽屉三条路**只报展开、不报收起**
   * (勘察记在正本 §13.1.4 ①),于是贴底时收起一张多步卡,屏上其余内容整体往下掉。
   */
  const report = useGeometryReport()
  const [open, setOpen] = useState(false)
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(EMPTY_KEYS)
  const [awaiting, setAwaiting] = useState(false)
  const expanded = open
  const cardRef = useRef<HTMLDivElement | null>(null)

  /*
   * ── 两格镜像,只为「这一下是开还是合」(2026-09-12)────────────────────────
   * 开合都要报一句给几何那一侧(`content/geometry-report.ts`),而这两只回调的身份
   * 必须**恒定** —— 它们一路传到头行与每一行上,身份一变那几层的 memo 就白短路了
   * (FLIP 那 916 次强排版的同款账)。把当前值读进 ref,于是判据拿得到「此刻开着
   * 没有」而依赖表仍是空的。副作用**不放进 setState 的 updater**:updater 在
   * StrictMode 下会跑两遍。
   */
  const openRef = useRef(open)
  openRef.current = open
  const openKeysRef = useRef(openKeys)
  openKeysRef.current = openKeys

  /*
   * ── **三条路一个锚:这张卡自己**(G 线 P2-b)──────────────────────────────
   * 整卡开合、聚合行开合、抽屉开合 —— 缩掉的高都在这张卡里,而**按住卡的顶边就
   * 按住了缩点以上的一切**(卡顶到那一行之间的内容一个字没变)。所以不必让每一行
   * 各报各的,`cardRef` 是这三条路共同的「被点的那一块」。
   *
   * 动效档「无」照报,`durationMs` 给 0 —— 那一档没有过渡,但钳位照样发生。
   */
  const toggleDurMs = () => (currentMotionTier() === 'none' ? 0 : CARD_FLIP_MS)
  const toggleOpen = useCallback(() => {
    setOpen(report.toggle({ el: cardRef.current, open: !openRef.current, durationMs: toggleDurMs() }))
  }, [report])
  const toggleKey = useCallback(
    (key: string) => {
      const next = report.toggle({
        el: cardRef.current,
        open: !openKeysRef.current.has(key),
        durationMs: toggleDurMs(),
      })
      setOpenKeys((current) => {
        const keys = new Set(current)
        if (next) keys.add(key)
        else keys.delete(key)
        return keys
      })
    },
    [report],
  )

  // 有活步才需要一只钟:一条会话里九成的工具卡是收场了的,它们不该有定时器。
  const live = card.steps.some(isLiveStep)
  const now = useLiveClock(READOUT_TICK_MS, live)

  /*
   * ── 活槽位只进不退(R 线 F1)────────────────────────────────────────────────
   * 判据整条在 `card.ts` 的 `pickSlotIndex` 上(连同它的病历)。这里只持有那一格
   * 「上一次指到哪」—— 一张卡一格,**这是它的状态,不是那个纯函数的**。
   * 写 ref 不进 effect:取 `max` 是幂等的,StrictMode 跑两遍是同一个答案
   * (与上面 `openRef` 那两格同一条理由)。
   */
  const slotFloor = useRef(0)
  const slotIndex = live || card.steps.length > 1
    ? pickSlotIndex(card.steps, now, slotFloor.current)
    : 0
  slotFloor.current = slotIndex
  const slot = card.steps[slotIndex]
  const multi = card.steps.length > 1

  /*
   * 谁看得见 —— **一次算清**,行自己不判。
   *
   * 收起:只有活槽位那一行;展开:全部,但被快步骤门挡住的那一步除外
   * (它还没够格露 busy 形);聚合行下的逐条要那一格开着才看得见。
   */
  const visible = useMemo(() => {
    const ids = new Set<string>()
    /*
     * **默认收起**:working group 只露头行,一行工具都不露(单发也是)。
     * 审批槽在行外,该出现时照样出现(见下面的 PermissionSlot)。
     */
    if (!expanded) return ids
    for (const entry of card.entries) {
      const aggregated = multi && expanded && !expandAggregates && entry.count > 1
      for (const step of entry.children) {
        const id = step.row.callId
        if (aggregated ? openKeys.has(aggregateKey(entry)) : expanded || !multi || step === slot) {
          ids.add(id)
        }
      }
    }
    /*
     * 快步骤门:还没够格露 busy 形的步不露面 —— 除非它就是活槽位
     * (那时卡上一行都没有,空着比闪更糟)。
     *
     * 用户**亲手展开**时这一门不生效:他要看的是这一卡的全部步,不是
     * 壳替他筛掉的那些。门挡的是收起态的自动露面。
     */
    if (!expanded) {
      for (const step of card.steps) {
        if (!isBusyRevealed(step, now) && step !== slot) ids.delete(step.row.callId)
      }
    }
    return ids
  }, [card.entries, card.steps, multi, expanded, expandAggregates, openKeys, slot, now])

  /*
   * FLIP 的触发条件:**结构**变了才量高。
   *
   * 逐帧的文字补丁(耗时在走、命令逐字长)不改高度,量它只是每 100ms 强排一次版。
   * 所以这里把「谁在、谁看得见、谁开着」拼成一个字符串当依赖 —— 它变了才是第 8 条
   * 说的那种「结构变化」。
   */
  const structure = `${multi}|${expanded}|${card.steps.length}|${[...visible].join(',')}|${[...openKeys].sort().join(',')}`
  /* 09-12:机制搬去 `ui/flip-height`(第二个消费者 = composer 候选抽屉),
   * 这里剩下的只有这一族自己的三格配方 —— 账本、时长 token 与它的 JS 镜像。 */
  useFlipHeight(cardRef, structure, { book: cardHeights, durVar: '--dur-card-flip', durMs: CARD_FLIP_MS, enabled: flipHeight })

  /*
   * 底缘那条进度条(§6.2「执行中」列,C2-b)。
   *
   * **只有工具真报了 `ratio` 才有** —— 一条恒为 0 的条是造事实。它绝对定位在卡
   * 的底缘,不占布局(§6.5 第 2 条几何锁:画不画都不动卡高,所以它也不进上面
   * 那个 `structure` —— 它不是「结构变化」,量高会白白多一次强排版)。
   */
  const sessionId = ctx.sessionId
  const callIds = useMemo(() => card.steps.map((step) => step.row.callId), [card.steps])
  const onPending = useCallback((pending: boolean) => {
    setAwaiting(pending)
    if (pending) setOpen(true)
  }, [])

  return (
    /*
     * 段只渲染一个元素、不加包裹层(SegmentView 的纪律),所以这个 `div` **自己**
     * 就是那张卡。一步与多步在这里是同一个元素、同一批类名 —— 第二次调用到达时
     * React 在同一位置见到的还是它,打补丁不重挂(09-01 P2 那条真机判例)。
     *
     * 色调**不在卡上** —— 一张卡里可以同时有 busy / ok / bad 三行,挂在卡上会让
     * 后代选择器把每一行都染成同一色。它在各行自己身上。
     */
    <div
      ref={cardRef}
      className={`${s.toolCard} ${s.grouped}`}
      data-tool-card="true"
      data-multi={multi || undefined}
      data-open={expanded || undefined}
      data-slot="tool"
    >
      {card.head && (
        <ToolCardHeadRow
          t={t}
          head={card.head}
          steps={card.steps}
          settled={settled}
          thinking={card.thinking === true}
          awaiting={awaiting}
          open={open}
          now={now}
          onToggle={toggleOpen}
        />
      )}
      <div className={s.list}>
        {card.entries.map((entry) => (
          <ToolCardEntryRows
            key={aggregateKey(entry)}
            t={t}
            entry={entry}
            ctx={ctx}
            aggregated={multi && expanded && !expandAggregates && entry.count > 1}
            showAggregate={!expandAggregates}
            aggregateOpen={openKeys.has(aggregateKey(entry))}
            onToggleAggregate={toggleKey}
            visible={visible}
            openKeys={openKeys}
            onToggleDrawer={toggleKey}
            now={now}
          />
        ))}
      </div>
      {/*
        * 进度条:`role="progressbar"` + 三个 aria 值,读屏因此读得出「几成」。
        * 只改 `width`(合成器上的一格),不改任何参与布局的属性 —— §6.5 第 1 条
        * 「零重挂」在这一格上的落点是:同一个节点从 12% 走到 87%,不换元素。
        */}
      {/*
        * **审批槽**(应用级许可 · 壳半边,2026-09-10)。
        *
        * 落点在行列之外、进度条之前:一张等着人答的卡在**收起态也必须看得见**,
        * 而行在收起态是 `hidden` 的(§6.5 第 1 条)。一步一格槽,理由(订阅粒度)
        * 写在 `PermissionSlot` 头上;没有审批时它画 `null`,一个 DOM 节点都不多。
        *
        * `ctx.sessionId` 缺席 = **这里没有会话**(查看器里回放一份 markdown 也会
        * 长出工具卡)。那时整格不画 —— 画一颗按下去不知道打给谁的键,比不画糟。
        */}
      {sessionId !== undefined && (
        <PermissionWatch sessionId={sessionId} callIds={callIds} onPending={onPending} />
      )}
      {sessionId !== undefined &&
        card.steps.map((step) => (
          <PermissionSlot
            key={step.row.callId}
            sessionId={sessionId}
            toolCallId={step.row.callId}
          />
        ))}
    </div>
  )
})

/**
 * 读数的刷新节拍。
 *
 * 100ms 是「读数」该有的节拍:比它慢,秒的小数位会一顿一顿;比它快,除了多烧几次
 * 渲染什么都不多。它**不是动效时长** —— 动效档一格都不动它,所以它没有 CSS token
 * (与 `TailSlot.READOUT_TICK_MS` 同一条判;两处归并等 C1 的消息尾读数落地)。
 */
const READOUT_TICK_MS = 100

const EMPTY_KEYS: ReadonlySet<string> = new Set<string>()

/** 一格的稳定身份:工具名 + 这一格第一步的 callId —— 前后两帧同一格就是同一个串。 */
function aggregateKey(entry: ToolCardEntry): string {
  return `${entry.tool}:${entry.children[0]?.row.callId ?? ''}`
}

/**
 * 一格:聚合行(可有可无)+ 它的逐条。
 *
 * 逐条**永远渲染**,看不看得见由 `hidden` 说 —— 这是第 1 条「行不重挂」的落点:
 * 一行从第一个参数 delta 到收场是同一个 DOM 节点,收起 / 展开 / 换活槽位都只是
 * 改那个属性。
 */
function ToolCardEntryRows({
  t,
  entry,
  ctx,
  aggregated,
  showAggregate,
  aggregateOpen,
  onToggleAggregate,
  visible,
  openKeys,
  onToggleDrawer,
  now,
}: {
  t: TFn
  entry: ToolCardEntry
  ctx: BlockCtx
  aggregated: boolean
  showAggregate: boolean
  aggregateOpen: boolean
  onToggleAggregate: (key: string) => void
  visible: ReadonlySet<string>
  openKeys: ReadonlySet<string>
  onToggleDrawer: (key: string) => void
  now: number
}) {
  const key = aggregateKey(entry)
  return (
    <>
      {showAggregate && entry.count > 1 && (
        <AggregateRow
          t={t}
          entry={entry}
          open={aggregateOpen}
          hidden={!aggregated}
          onToggle={() => onToggleAggregate(key)}
        />
      )}
      {entry.children.map((step) => (
        <ToolStepRow
          key={step.row.callId}
          step={step}
          ctx={ctx}
          hidden={!visible.has(step.row.callId)}
          child={aggregated}
          drawerOpen={openKeys.has(drawerKey(step))}
          onToggleDrawer={onToggleDrawer}
          // 收场了的行拿到的「此刻」恒为 0:它的 memo 因此在 10Hz 的时钟下一次都不算。
          now={isLiveStep(step) ? now : 0}
        />
      ))}
    </>
  )
}

function drawerKey(step: ToolStepModel): string {
  return `drawer:${step.row.callId}`
}

const CaretIcon = resolveIcon('ChevronRight')
const FailIcon = resolveIcon('X')

/**
 * 头行 —— 与步行**同一套栅格**:图标位画一叠最多三枚工具图标、名位画摘要句、
 * 右端画总耗时与失败点。
 *
 * 它是**结构件**(视觉本该定制),三类判的第三类:皮肤留本地、清 UA 归 ButtonBase。
 */
export function ToolCardHeadRow({
  t,
  head,
  steps,
  settled,
  thinking,
  awaiting,
  open,
  now,
  onToggle,
}: {
  t: TFn
  head: ToolCardHead
  steps: readonly ToolStepModel[]
  settled: boolean
  thinking: boolean
  awaiting: boolean
  open: boolean
  now: number
  onToggle: () => void
}) {
  const running = !settled || head.live
  const held = useRef<HeadLine | undefined>(undefined)
  const liveStep = steps.find(isLiveStep)
  const shown = liveStep !== undefined && (held.current === undefined || isBusyRevealed(liveStep, now))
  const line = running
    ? runningLine(t, head, shown ? liveStep : undefined, thinking, awaiting, held.current)
    : settledLine(t, head)
  held.current = running ? line : undefined
  const cancelled = running ? 0 : steps.filter((step) => step.row.status === 'cancelled').length
  const failed = running ? 0 : Math.max(0, head.failed - cancelled)
  const duration = !running && head.durationMs !== undefined ? formatDuration(head.durationMs) : undefined
  const shimmer = running && !awaiting
  const tone = running ? 'busy' : failed > 0 || cancelled > 0 ? 'bad' : 'ok'
  return (
    <ButtonBase
      className={s.workingHead}
      data-tool-head="true"
      data-tool-tone={tone}
      aria-expanded={open}
      onClick={onToggle}
    >
      <HeadRoll id={line.id} text={line.text} shimmer={shimmer} enter={running} />
      {failed > 0 && <span className={s.headFailed}>{t('chat.toolGroup.failed', { n: failed })}</span>}
      {cancelled > 0 && <span className={s.headMeta}>{t('chat.toolGroup.cancelled', { n: cancelled })}</span>}
      {duration !== undefined && <span className={s.headMeta}>{duration}</span>}
      <CaretIcon className={s.caret} strokeWidth={2} aria-hidden="true" />
    </ButtonBase>
  )
}

interface HeadLine {
  id: string
  text: string
}

function settledLine(t: TFn, head: ToolCardHead): HeadLine {
  const text = (head.counts ?? [])
    .map((one) => t(plural(one.count, one.summaryOne, one.summaryMany), { ...one.summaryVars, count: one.count }))
    .join(' · ')
  return { id: 'settled', text }
}

function runningLine(
  t: TFn,
  head: ToolCardHead,
  shownStep: ToolStepModel | undefined,
  thinking: boolean,
  awaiting: boolean,
  held: HeadLine | undefined,
): HeadLine {
  if (awaiting) return { id: 'awaiting', text: t('chat.process.awaiting') }
  if (head.live && shownStep !== undefined) {
    const text = stepLine(t, head)
    if (text !== undefined) return { id: `step:${shownStep.call.id}`, text }
  }
  if (head.live && held !== undefined) return held
  const key = thinking ? 'chat.tool.thinking' : 'chat.tool.waiting'
  return { id: key, text: t(key) }
}

function stepLine(t: TFn, head: ToolCardHead): string | undefined {
  if (head.action === undefined) return head.detail
  const action = t(head.action.key, head.action.vars)
  return head.detail ? `${action} · ${head.detail}` : action
}

function HeadRoll({ id, text, shimmer, enter }: { id: string; text: string; shimmer: boolean; enter: boolean }) {
  const [roll, setRoll] = useState<{ prev?: string; id: string; text: string; turn: number }>(() =>
    enter ? { prev: '', id, text, turn: 0 } : { id, text, turn: 0 },
  )
  if (roll.id !== id) setRoll({ prev: roll.text, id, text, turn: roll.turn + 1 })
  else if (roll.text !== text) setRoll({ ...roll, text })
  return (
    <span className={s.workingTitle}>
      <span key={roll.turn} className={s.rollStack} data-roll={roll.prev !== undefined || undefined}>
        {roll.prev !== undefined && (
          <span className={s.rollPrev} aria-hidden="true">
            {roll.prev}
          </span>
        )}
        <span
          className={s.rollText}
          data-tool-head-shimmer="true"
          data-shimmer-text={roll.text}
          data-shimmer={shimmer ? '' : undefined}
        >
          <span className={s.workingTitleText} data-tool-head-title="true">
            {roll.text}
          </span>
        </span>
      </span>
    </span>
  )
}

export function ToolStatusHead({ thinking }: { thinking: boolean }) {
  const t = useT()
  const line = t(thinking ? 'chat.tool.thinking' : 'chat.tool.waiting')
  return (
    <div className={`${s.workingHead} ${s.statusHead}`} data-slot="tool" data-tool-status-head="true">
      <HeadRoll id={line} text={line} shimmer enter={false} />
    </div>
  )
}

function AggregateRow({
  t,
  entry,
  open,
  hidden,
  onToggle,
}: {
  t: TFn
  entry: ToolCardEntry
  open: boolean
  hidden: boolean
  onToggle: () => void
}) {
  const Icon = resolveIcon(entry.row.icon)
  return (
    <ButtonBase
      className={s.row}
      data-tool-aggregate="true"
      data-tool-tone={entry.failed > 0 ? 'bad' : 'ok'}
      aria-expanded={open}
      hidden={hidden}
      onClick={onToggle}
    >
      <Icon className={s.toolIcon} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.toolName}>{entry.tool}</span>
      <span className={s.times}>{t('chat.toolGroup.times', { n: entry.count })}</span>
      <span className={s.toolRight}>
        {entry.failed > 0 && (
          <span className={s.failed}>{t('chat.toolGroup.failed', { n: entry.failed })}</span>
        )}
      </span>
    </ButtonBase>
  )
}

/**
 * 一步的一行(+ 拉开的抽屉)。
 *
 * `memo` 挡的是 10Hz 那只钟:收场了的行 `now` 恒为 0,props 逐帧全等,一次都不重算。
 */
const ToolStepRow = memo(function ToolStepRow({
  step,
  ctx,
  hidden,
  child,
  drawerOpen,
  onToggleDrawer,
  now,
}: {
  step: ToolStepModel
  ctx: BlockCtx
  hidden: boolean
  child: boolean
  drawerOpen: boolean
  onToggleDrawer: (key: string) => void
  now: number
}) {
  const t = useT()
  const { row, call } = step
  const live = isLiveStep(step)

  /*
   * 活性读数(§6.6)。判据是**静默时长**,不是猜测 —— 壳只会说「多久没收到数据」,
   * 「它卡住了」永远不是壳的判断(真正的收场是引擎那侧的超时与重试)。
   *
   * 收场了的行不算:`now` 是 0,而它本来也没有「还在等」这回事。
   */
  // 「这台从什么时候开始等它」—— 冷开会话时账本里那次没有结局的老调用靠它,
  // 静默从**打开会话**算起而不是从对端两年前的钟算起(见 `silentMsOf`)。
  const watchedSince = useRef(0)
  if (live && now > 0 && watchedSince.current === 0) watchedSince.current = now
  const silentMs = live && now > 0 ? silentMsOf(call, watchedSince.current, now) : 0
  const stall: StallLevel = live ? stallLevel(silentMs) : 'none'
  const tone: ToolTone = stall === 'none' ? toolTone(row.status) : 'warn'

  // 抽屉状态住组件本地,**不进模型**:「这一行现在是开着的」是这台屏幕此刻的事,
  // 不是这次调用的事实。进了模型,同一条消息在两个窗口里就得共享展开态。
  //
  // 能不能展开由 `EXPANDABLE_STATUSES` 说:收场了的三档 + 执行中(拍点 ⑩)。
  // 参数生成中仍然不能 —— 那一刻连一份参数都摆不出来。
  const progress = stepProgress(step)
  const silent = useMemo(() => isSilentOutput(call), [call])
  const expandable = EXPANDABLE_STATUSES.has(row.status) && !(silent && !progress?.outputTail)
  const toggle = useCallback(() => onToggleDrawer(drawerKey(step)), [onToggleDrawer, step])

  /*
   * ── 进场闩:一行只淡入一次,而且只在它**真的是进场**那一帧(R 线 F1)──────────
   *
   * 病历(真机读数在正本 §8):从前这里每帧现算
   * `live && isBusyRevealed(step, now)`,于是同一行的 `data-reveal` 一趟里翻**四次**
   * —— 参数流到 250ms 时 null→busy(淡入一次)、转执行那一拍 `stepStartedAt` 换成更晚
   * 的 `startTime` 把它翻回 null、300ms 后再翻成 busy(**再淡入一次**)。而这一行那时
   * **已经在屏上、不透明度是 1**:进场动画把一行画好的东西按回 0 再走一遍,人眼看见的
   * 就是一次闪。
   *
   * 修法是把「淡入」还给它本来的意思:**淡入属于「这一行出现了」,不属于
   * 「它跨过了 250ms 门槛」**。所以闩在这一行**第一次露面**那一帧记下「它是不是以
   * busy 形进来的」,此后一个字不改。`isBusyRevealed` 的门槛保留它自己的本意 ——
   * 它管的是**看不看得见**(`visible` 那一格),快步骤因此仍然一帧 busy 形都不露。
   *
   * 淡入那一下由**浏览器**判:`@starting-style`(`ToolCard.module.css`)只在这个元素
   * 第一次被画出来时给一个 0,重挂 / 打补丁都不会再播 —— 这正是从前用 `animation`
   * 时「属性一加就重播」的反面。
   */
  const enteredLive = useRef<boolean | null>(null)
  if (!hidden && enteredLive.current === null) enteredLive.current = live
  const reveal = enteredLive.current ? 'busy' : undefined

  const face = (
    <ToolRowFace
      t={t}
      row={row}
      tone={tone}
      stall={stall}
      silentMs={silentMs}
      now={now}
      // 活耗时的起点是**调用**的事实(引擎记的执行起点),不是那一行的 ——
      // 所以它从这里传下去,不往 `ToolRowModel` 里塞一个只有渲染用得着的字段。
      startedAt={stepStartedAt(call)}
      // 进度同理:它是**这次调用此刻**的读数,不是那一行的静态属性。
      progress={progress}
      open={drawerOpen}
    />
  )

  return (
    <>
      {/*
        * 一行工具是**结构件**(图标 · 名 · 摘要 · 右端读数,视觉本该定制)——
        * 三类判的第三类,皮肤留本地、清 UA 归 `ui/ButtonBase`。
        *
        * ── 能不能展开**不换标签**(R 线 F1,纪律第 1 条的兑现)────────────────
        * 从前这里是 `expandable ? ButtonBase : div`:参数收齐转执行那一拍
        * `EXPANDABLE_STATUSES` 从假翻真,元素型跟着从 DIV 换成 BUTTON —— 而
        * **换元素型就是换节点**,React 把整行卸载重挂(真机读数:八格场景里每一行
        * `重挂 1 · 换元素 1 ["DIV","BUTTON"]`),新生的 BUTTON 又从头播一次进场动画。
        * 第 4 条从前把它列成「明许的三处换挡之一」,那是拿注释给一次重挂开赦免;
        * 这一行现在**永远是同一个 BUTTON**,等于给它补上了块契约里的 `settled: 'same'`。
        *
        * 不能展开时不用 `disabled` 而用 `aria-disabled`:`disabled` 会把它整个从
        * 无障碍树上摘掉,读屏连「这里有一行工具」都念不出来。`tabIndex={-1}` 把它
        * 移出 Tab 序 —— 从前那条「假按钮会停焦点」的顾虑由这一格接着守,而
        * 「读屏会念它可点」由 `aria-disabled` 接着守。
        */}
      <ButtonBase
        className={s.row}
        data-call-id={row.callId}
        data-tool-status={row.status}
        data-tool-tone={tone}
        data-child={child || undefined}
        data-reveal={reveal}
        hidden={hidden}
        aria-expanded={expandable ? drawerOpen : undefined}
        aria-disabled={expandable ? undefined : true}
        tabIndex={expandable ? undefined : -1}
        onClick={expandable ? toggle : undefined}
      >
        {face}
        <CaretIcon className={s.rowCaret} data-disabled={expandable ? undefined : ''} strokeWidth={2} aria-hidden="true" />
      </ButtonBase>
      {drawerOpen && !hidden && (
        <div className={s.stepDrawer} data-command={row.command !== undefined || undefined}>
          <ToolDrawer call={call} ctx={ctx} live={live} progress={progress} />
        </div>
      )}
      {/* 卡脚(ACP A2-c):工具自报的位置与终端。跟着行的可见性走 —— 收起的多步卡里
        * 只有活槽位那一行有脚;两格都缺席时它画 null。判词与三张状态表在组件头上。 */}
      {!hidden && <ToolStepFoot row={row} />}
    </>
  )
})

function isSilentOutput(call: ToolStepModel['call']): boolean {
  if (resolveToolPresenter(call).drawer?.(call) !== 'output') return false
  return !toolOutputText(call)?.trim() && toolResultReference(call) === undefined
}

/** 一行的四格:图标 · 名 · 摘要 · 右端。三种形态共用。 */
function ToolRowFace({
  t,
  row,
  tone,
  stall,
  silentMs,
  now,
  startedAt,
  progress,
  open,
}: {
  t: TFn
  row: ToolRowModel
  tone: ToolTone
  stall: StallLevel
  silentMs: number
  now: number
  startedAt?: number
  progress?: ToolProgress
  open: boolean
}) {
  const Icon = resolveIcon(row.icon)
  // 家目录:一格宿主事实,拿到之前是 null = 不缩(判词在 `data/home-dir`)。
  const home = useHomeDir()
  const streaming = row.status === 'input-streaming'
  /*
   * 摘要三级(§6.2「执行中」列,C2-b):
   *
   *  · **静默**了就换成读数 —— 「命令逐字长」这句话在数据停了之后就是假的
   *    (这一级最先判,进度也压不过它:有进度就不会静默);
   *  · 有**进度**就说进度(输出尾行 → 工具那一句),那是它此刻真的在干的事;
   *  · 都没有就是今天那一份(presenter 算出来的参数摘要)。
   */
  const summary = progressSummary(progress) ?? row.summary
  const right = (
    <span className={s.toolRight}>
      <ToolRightText t={t} row={row} tone={tone} now={now} startedAt={startedAt} />
    </span>
  )

  if (row.command !== undefined) {
    const shimmer = row.status === 'executing' && stall === 'none' && !open
    return (
      <>
        <span className={s.prompt} aria-hidden="true">$</span>
        <span
          className={s.command}
          data-tool-command="true"
          data-shimmer-text={row.command}
          data-shimmer={shimmer ? '' : undefined}
        >
          <span className={s.commandText}>
            {row.command}
            {streaming && <span className={s.cursor} aria-hidden="true" />}
          </span>
        </span>
        {right}
      </>
    )
  }

  return (
    <>
      <Icon className={s.toolIcon} strokeWidth={1.75} aria-hidden="true" />
      {/* 全名走 `ui/Tooltip`(禁 native `title=`):行上画的是短名,长的那一句
        * (带参数的标题)在悬停时说。cloneElement 注入,不多包一层 DOM。 */}
      <Tooltip content={renderTitleTip(row.title, home)}>
        <span className={s.toolName}>{row.name}</span>
      </Tooltip>
      {(summary || streaming) && (
        <span className={s.toolSummary}>
          {summary}
          {/* 参数还在长:一枚打字光标。右端因此**不写字** —— 光标已经说了。 */}
          {streaming && <span className={s.cursor} aria-hidden="true" />}
        </span>
      )}
      {right}
    </>
  )
}

/**
 * 右端那一格。
 *
 * 三段各说各的(§6.2):
 *  · **参数生成中**:什么都不写 —— 光标已经说了「还在长」,再补一句「参数生成中」
 *    就是同一件事说两遍(而它还会在收齐那一帧消失,平添一次跳)。
 *  · **执行中**:活的耗时,10Hz 走。从前那句「执行中」退役 —— 一个不变的词
 *    在数据停了之后一个字都不变,正是用户报的「不知道它是不是卡住了」。
 *  · **收场**:成果词 + 耗时。成功那一支**允许什么都不显示**:没有成果词、也没算出
 *    耗时时右端就是空的。这正是「无打卡词」的意思 —— 宁可空着,不拿一句「已完成」去填。
 */
function ToolRightText({
  t,
  row,
  tone,
  now,
  startedAt,
}: {
  t: TFn
  row: ToolRowModel
  tone: ToolTone
  now: number
  startedAt?: number
}) {
  if (row.status === 'input-streaming') return null

  /*
   * 工具自报的「跑到哪一步」(ACP A2-c:`pending` / `in_progress` → 「等待 / 进行中」)。
   * 只在调用还在跑时说;它**替**状态词,不替耗时 —— 耗时是这一台量的事实,那一句是
   * 工具说的话,两件并排。收场之后 `row.phase` 自然没了(结局不带它)。
   */
  const phase = tone === 'busy' && row.phase ? (
    <span className={s.toolOutcome} data-tool-phase={row.phase}>{t(TOOL_PHASE_KEYS[row.phase])}</span>
  ) : null

  if (row.status === 'executing') {
    // 算不出起点就不画:一个从 0 开始重新跑的读数比没有读数更误导人。
    const elapsed = startedAt !== undefined && now > 0 ? now - startedAt : undefined
    return (
      <>
        {phase}
        {elapsed !== undefined && <span className={s.toolDuration}>{formatDuration(elapsed)}</span>}
      </>
    )
  }
  if (phase) return phase

  if (tone === 'ok') {
    return (
      <>
        {row.outcome && <span className={s.toolOutcome}>{outcomeText(t, row.outcome)}</span>}
        {row.durationMs !== undefined && (
          <span className={s.toolDuration}>{formatDuration(row.durationMs)}</span>
        )}
      </>
    )
  }
  const text = row.outcome ? outcomeText(t, row.outcome) : toolStatusLabel(t, row.status)
  if (tone !== 'bad') return <span className={s.toolOutcome}>{text}</span>
  return (
    <>
      <span className={s.failMark} data-tool-fail="true">
        <FailIcon className={s.failIcon} strokeWidth={2.25} aria-hidden="true" />
        {text}
      </span>
      {row.durationMs !== undefined && <span className={s.toolDuration}>{formatDuration(row.durationMs)}</span>}
    </>
  )
}

/** 工具自报的两档 → 字典键。一张明表,理由与 `status.ts` 的 `TOOL_STATUS_KEYS` 同一条(不拼键)。 */
const TOOL_PHASE_KEYS = {
  pending: 'chat.tool.phasePending',
  in_progress: 'chat.tool.phaseInProgress',
} as const satisfies Record<NonNullable<ToolRowModel['phase']>, MessageKey>

/** 模型说的是「哪一句 + 变量」;翻译发生在这里,所以切语言当场生效。 */
export function outcomeText(t: TFn, outcome: ToolOutcomeModel): string {
  return 'text' in outcome ? outcome.text : t(outcome.key, outcome.vars)
}

