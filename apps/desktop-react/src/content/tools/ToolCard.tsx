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
import { renderTitleTip } from '../title-tip'
import { useHomeDir } from '../../data/home-dir'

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
  expandAggregates?: boolean
  flipHeight?: boolean
}) {
  const t = useT()
  const report = useGeometryReport()
  const [open, setOpen] = useState(false)
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(EMPTY_KEYS)
  const [awaiting, setAwaiting] = useState(false)
  const expanded = open
  const cardRef = useRef<HTMLDivElement | null>(null)

  const openRef = useRef(open)
  openRef.current = open
  const openKeysRef = useRef(openKeys)
  openKeysRef.current = openKeys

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

  const live = card.steps.some(isLiveStep)
  const now = useLiveClock(READOUT_TICK_MS, live)

  const slotFloor = useRef(0)
  const slotIndex = live || card.steps.length > 1
    ? pickSlotIndex(card.steps, now, slotFloor.current)
    : 0
  slotFloor.current = slotIndex
  const slot = card.steps[slotIndex]
  const multi = card.steps.length > 1

  const visible = useMemo(() => {
    const ids = new Set<string>()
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
    if (!expanded) {
      for (const step of card.steps) {
        if (!isBusyRevealed(step, now) && step !== slot) ids.delete(step.row.callId)
      }
    }
    return ids
  }, [card.entries, card.steps, multi, expanded, expandAggregates, openKeys, slot, now])

  const structure = `${multi}|${expanded}|${card.steps.length}|${[...visible].join(',')}|${[...openKeys].sort().join(',')}`
  useFlipHeight(cardRef, structure, { book: cardHeights, durVar: '--dur-card-flip', durMs: CARD_FLIP_MS, enabled: flipHeight })

  const sessionId = ctx.sessionId
  const callIds = useMemo(() => card.steps.map((step) => step.row.callId), [card.steps])
  const onPending = useCallback((pending: boolean) => {
    setAwaiting(pending)
    if (pending) setOpen(true)
  }, [])

  return (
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

const READOUT_TICK_MS = 100

const EMPTY_KEYS: ReadonlySet<string> = new Set<string>()

function aggregateKey(entry: ToolCardEntry): string {
  return `${entry.tool}:${entry.children[0]?.row.callId ?? ''}`
}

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

  const watchedSince = useRef(0)
  if (live && now > 0 && watchedSince.current === 0) watchedSince.current = now
  const silentMs = live && now > 0 ? silentMsOf(call, watchedSince.current, now) : 0
  const stall: StallLevel = live ? stallLevel(silentMs) : 'none'
  const tone: ToolTone = stall === 'none' ? toolTone(row.status) : 'warn'

  const progress = stepProgress(step)
  const silent = useMemo(() => isSilentOutput(call), [call])
  const expandable = EXPANDABLE_STATUSES.has(row.status) && !(silent && !progress?.outputTail)
  const toggle = useCallback(() => onToggleDrawer(drawerKey(step)), [onToggleDrawer, step])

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
      startedAt={stepStartedAt(call)}
      progress={progress}
      open={drawerOpen}
    />
  )

  return (
    <>
      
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
      
      {!hidden && <ToolStepFoot row={row} />}
    </>
  )
})

function isSilentOutput(call: ToolStepModel['call']): boolean {
  if (resolveToolPresenter(call).drawer?.(call) !== 'output') return false
  return !toolOutputText(call)?.trim() && toolResultReference(call) === undefined
}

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
  const home = useHomeDir()
  const streaming = row.status === 'input-streaming'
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
      
      <Tooltip content={renderTitleTip(row.title, home)}>
        <span className={s.toolName}>{row.name}</span>
      </Tooltip>
      {(summary || streaming) && (
        <span className={s.toolSummary}>
          {summary}
          
          {streaming && <span className={s.cursor} aria-hidden="true" />}
        </span>
      )}
      {right}
    </>
  )
}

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

  const phase = tone === 'busy' && row.phase ? (
    <span className={s.toolOutcome} data-tool-phase={row.phase}>{t(TOOL_PHASE_KEYS[row.phase])}</span>
  ) : null

  if (row.status === 'executing') {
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

const TOOL_PHASE_KEYS = {
  pending: 'chat.tool.phasePending',
  in_progress: 'chat.tool.phaseInProgress',
} as const satisfies Record<NonNullable<ToolRowModel['phase']>, MessageKey>

export function outcomeText(t: TFn, outcome: ToolOutcomeModel): string {
  return 'text' in outcome ? outcome.text : t(outcome.key, outcome.vars)
}

