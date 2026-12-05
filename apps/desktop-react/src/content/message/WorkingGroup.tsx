import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { resolveIcon } from '../../components/icons'
import { useLiveClock } from '../../components/useLiveClock'
import { formatDuration } from '../../format/quantity'
import { useT } from '../../i18n'
import { useChatSourceOf } from '../../data/chat-source'
import { Fold, FoldTrigger } from '../../ui/Fold'
import type { BlockCtx } from '../blocks/registry'
import { useGeometryReport } from '../geometry-report'
import type { GeometryReport } from '../geometry-report'
import type { SegmentModel, ToolCardModel } from '../model/segments'
import { isLiveStep } from '../tools/card'
import s from './WorkingGroup.module.css'

const CaretIcon = resolveIcon('ChevronRight')
const TICK_MS = 100
const FOLD_END_ATTR = 'data-turn-fold-end'
const READING_DEPTH = 4

type ViewPlace = 'above' | 'visible' | 'below' | 'unknown'

export function WorkingGroupHead({
  process,
  streaming,
  hasFinal,
  retire = false,
  startedAt,
  ctx,
  onRetire,
}: {
  process: readonly SegmentModel[]
  streaming: boolean
  hasFinal: boolean
  retire?: boolean
  startedAt?: number
  ctx?: BlockCtx
  onRetire?: () => void
}) {
  const t = useT()
  const report = useGeometryReport()
  const now = useLiveClock(TICK_MS, streaming)
  const rootRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const touched = useRef(false)
  const wasStreaming = useRef(streaming)
  const answerAt = useRef<number | undefined>(undefined)
  const endedAt = useRef<number | undefined>(undefined)
  const [open, setOpen] = useState(() => streaming || !hasFinal)

  const cards = cardsOf(process)
  const hasBody = process.some((segment) => segment.kind !== 'thinking')
  const thinking = process.some((segment) => segment.kind === 'thinking' && segment.thinking)
  const liveStep = cards.flatMap((card) => card.steps).find(isLiveStep)
  const action = liveStep
    ? liveStep.row.workingLabel ?? {
        key: 'chat.tool.working.generic' as const,
        vars: { tool: liveStep.call.toolName || liveStep.call.toolId },
      }
    : undefined

  if (streaming) {
    endedAt.current = undefined
    if (!hasFinal) answerAt.current = undefined
    else answerAt.current ??= now
  } else if (wasStreaming.current) {
    endedAt.current ??= Date.now()
  }

  const toolEnd = lastToolEnd(cards)
  const elapsed = startedAt === undefined
    ? undefined
    : answerAt.current !== undefined
      ? Math.max(0, answerAt.current - startedAt)
      : streaming
        ? undefined
        : toolEnd > 0
          ? Math.max(0, toolEnd - startedAt)
          : endedAt.current !== undefined
            ? Math.max(0, endedAt.current - startedAt)
            : undefined
  const answering = streaming && hasFinal && !action && !thinking
  const done = !streaming || answering
  const doneLabel = elapsed !== undefined
    ? t('chat.process.done', { time: formatDuration(elapsed) })
    : t('chat.tool.completed')
  const label = done
    ? doneLabel
    : action
      ? t(action.key, action.vars)
      : thinking
        ? t('chat.tool.thinking')
        : t('chat.tool.waiting')
  const shimmer = !done
  const expanded = open && hasBody

  useLayoutEffect(() => {
    const label = labelRef.current
    if (!shimmer || !label || typeof label.getAnimations !== 'function') return
    for (const animation of label.getAnimations({ subtree: true })) animation.startTime = 0
  }, [shimmer])

  useLayoutEffect(() => {
    if (!retire) return
    const head = rootRef.current
    if (head) {
      const kept = firstKeptAfter(head)
      const bottom = kept ? kept.getBoundingClientRect().top : head.getBoundingClientRect().bottom
      holdReading(report, readingAnchor(head.nextElementSibling), bottom - head.getBoundingClientRect().top)
    }
    onRetire?.()
  }, [retire, report, onRetire])

  useLayoutEffect(() => {
    if (streaming) {
      wasStreaming.current = true
      return
    }
    if (!wasStreaming.current) return
    wasStreaming.current = false
    if (retire || touched.current || !hasFinal) return
    const head = rootRef.current
    const end = head ? foldEndOf(head) : null
    if (!head || !end) return
    const after = end.nextElementSibling instanceof HTMLElement ? end.nextElementSibling : null
    if (after && placeInView(after) === 'below') return
    holdReading(report, readingAnchor(after), end.getBoundingClientRect().top - head.getBoundingClientRect().bottom)
    setOpen(false)
  }, [streaming, retire, hasFinal, report])

  const onOpenChange = useCallback(
    (next: boolean) => {
      touched.current = true
      const head = rootRef.current
      const end = head ? foldEndOf(head) : null
      const height = !next && head && end
        ? end.getBoundingClientRect().top - head.getBoundingClientRect().bottom
        : undefined
      setOpen(report.toggle({ el: head, open: next, durationMs: 0, ...(height !== undefined ? { height } : {}) }))
    },
    [report],
  )
  const openForPermission = useCallback(() => setOpen(true), [])
  const ignoreClick = (event: MouseEvent<HTMLElement>) => {
    if (!hasBody) event.preventDefault()
  }
  const ignoreKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!hasBody) event.preventDefault()
  }
  const callIds = cards.flatMap((card) => card.steps.map((step) => step.row.callId))

  return (
    <div
      ref={rootRef}
      className={s.group}
      data-slot="turn-fold"
      data-working-group=""
      data-turn-fold-head=""
      data-open={expanded ? '' : undefined}
    >
      <Fold open={expanded} onOpenChange={onOpenChange}>
        <FoldTrigger
          className={s.head}
          aria-disabled={hasBody ? undefined : true}
          onClick={ignoreClick}
          onKeyDown={ignoreKey}
        >
          <span
            ref={labelRef}
            className={s.label}
            data-shimmer-text={label}
            data-shimmer={shimmer ? '' : undefined}
          >
            <span className={s.labelText}>{label}</span>
          </span>
          <CaretIcon
            className={s.caret}
            data-idle={hasBody ? undefined : ''}
            strokeWidth={2}
            aria-hidden="true"
          />
        </FoldTrigger>
      </Fold>
      <span className={s.rule} aria-hidden="true" />
      {ctx?.sessionId !== undefined && callIds.length > 0 && (
        <PermissionAutoOpen sessionId={ctx.sessionId} callIds={callIds} onOpen={openForPermission} />
      )}
    </div>
  )
}

export function WorkingGroupEnd() {
  return <span className={s.foldEnd} data-turn-fold-end="" aria-hidden="true" />
}

function cardsOf(process: readonly SegmentModel[]): ToolCardModel[] {
  return process.flatMap((segment) => (segment.kind === 'tool-group' ? [segment.card] : []))
}

function lastToolEnd(cards: readonly ToolCardModel[]): number {
  return cards.reduce(
    (max, card) =>
      card.steps.reduce((inner, step) => {
        const { endTime, startTime, durationMs } = step.call
        const end = endTime ?? (startTime !== undefined && durationMs !== undefined ? startTime + durationMs : undefined)
        return end !== undefined ? Math.max(inner, end) : inner
      }, max),
    0,
  )
}

function foldEndOf(head: HTMLElement): HTMLElement | null {
  for (let node = head.nextElementSibling; node; node = node.nextElementSibling) {
    if (node instanceof HTMLElement && node.hasAttribute(FOLD_END_ATTR)) return node
  }
  return null
}

function firstKeptAfter(head: HTMLElement): HTMLElement | null {
  for (let node = head.nextElementSibling; node; node = node.nextElementSibling) {
    if (!(node instanceof HTMLElement) || node.hasAttribute(FOLD_END_ATTR)) continue
    if (node.getClientRects().length > 0) return node
  }
  return null
}

function holdReading(report: GeometryReport, anchor: HTMLElement | null, height: number): void {
  const port = anchor?.closest('[data-follow]')
  if (!anchor || !port || !(height > 0)) return
  const top = port.scrollTop
  report.toggle({ el: anchor, open: false, durationMs: 0, height })
  report.jump({ top: top - height })
}

function readingAnchor(start: Element | null): HTMLElement | null {
  const port = start?.closest('[data-follow]')
  if (!port) return null
  const view = port.getBoundingClientRect()
  const line = view.top + (Number.parseFloat(getComputedStyle(port).paddingBlockStart) || 0)
  let node: Element | null = start
  for (let depth = 0; node && depth < READING_DEPTH; depth += 1) {
    let straddling: Element | null = null
    for (let sibling: Element | null = node; sibling; sibling = sibling.nextElementSibling) {
      if (!(sibling instanceof HTMLElement) || sibling.hasAttribute(FOLD_END_ATTR)) continue
      if (sibling.getClientRects().length === 0) continue
      const rect = sibling.getBoundingClientRect()
      if (rect.bottom <= line) continue
      if (rect.top > view.bottom) break
      if (rect.top >= line) return sibling
      straddling ??= sibling
    }
    node = straddling?.firstElementChild ?? null
  }
  return null
}

function placeInView(el: HTMLElement): ViewPlace {
  const port = el.closest('[data-follow]')
  if (!port) return 'unknown'
  const view = port.getBoundingClientRect()
  const top = el.getBoundingClientRect().top
  if (top < view.top) return 'above'
  if (top > view.bottom) return 'below'
  return 'visible'
}

function PermissionAutoOpen({
  sessionId,
  callIds,
  onOpen,
}: {
  sessionId: string
  callIds: readonly string[]
  onOpen: () => void
}) {
  const lane = useChatSourceOf(sessionId, (state) => state.permissions)
  const pending = callIds.some((id) => {
    const ask = lane[id]
    return ask !== undefined && !ask.answered
  })
  useEffect(() => {
    if (pending) onOpen()
  }, [pending, onOpen])
  return null
}
