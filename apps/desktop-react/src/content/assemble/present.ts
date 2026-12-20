import type {
  ProjectedToolCall,
  ToolCardEntry,
  ToolCardModel,
  ToolRowModel,
  ToolStepModel,
} from '../model/segments'
import { headIcons, headText, isLiveStep } from '../tools/card'
import { resolveToolPresenter } from '../tools/presenter'
import { truncate } from '../tools/row'
import { titleTipText } from '../model/title-tip'
import '../tools/presenters'

export function presentToolRow(call: ProjectedToolCall): ToolRowModel {
  const presenter = resolveToolPresenter(call)
  const row = presenter.row(call)
  if (call.status !== 'input-streaming') return row

  const patch = presenter.partial?.(call)
  const streamed = { ...row, ...(patch ?? {}) }
  if (streamed.summary || streamed.name !== row.name) return streamed

  const args = (call as { streamingArgs?: string }).streamingArgs
  return args ? { ...streamed, summary: truncate(args, STREAMING_ARGS_MAX) } : streamed
}

const STREAMING_ARGS_MAX = 56

export function presentToolStep(call: ProjectedToolCall): ToolStepModel {
  return { row: presentToolRow(call), call }
}

export function presentToolCard(calls: readonly ProjectedToolCall[]): ToolCardModel {
  const steps: ToolStepModel[] = []
  const entries: ToolCardEntry[] = []
  let failed = 0
  let durationTotal: number | undefined

  for (const call of calls) {
    const tool = call.toolName || call.toolId
    const step = presentToolStep(call)
    steps.push(step)
    const isFailed = FAILED_STATUSES.has(call.status)
    if (isFailed) failed += 1
    if (call.durationMs !== undefined) durationTotal = (durationTotal ?? 0) + call.durationMs

    const last = entries[entries.length - 1]
    if (last && last.tool === tool) {
      last.count += 1
      last.children.push(step)
      if (isFailed) last.failed += 1
      continue
    }
    entries.push({
      tool,
      row: step.row,
      count: 1,
      children: [step],
      failed: isFailed ? 1 : 0,
    })
  }

  const face = calls.length > 0 ? resolveToolPresenter(calls[0]).face : undefined
  const uniform = face !== undefined && calls.every((call) => resolveToolPresenter(call).face === face)

  const liveStep = steps.find((step) => isLiveStep(step))
  const rail: { icon: string; status: ToolRowModel['status'] }[] = []
  for (const step of steps) {
    const icon = step.row.icon
    const status = step.row.status
    const hit = rail.find((one) => one.icon === icon)
    if (!hit) {
      rail.push({ icon, status })
      continue
    }
    if (isLiveStatus(status)) hit.status = status
    else if (hit.status !== 'executing' && hit.status !== 'input-streaming' && isFailedStatus(status)) {
      hit.status = status
    }
  }
  const counts: (NonNullable<ToolRowModel['workingCountLabel']> & {
    count: number
    summaryOne: NonNullable<ToolRowModel['workingSummaryLabel']>['one']
    summaryMany: NonNullable<ToolRowModel['workingSummaryLabel']>['many']
    summaryVars?: NonNullable<ToolRowModel['workingSummaryLabel']>['vars']
  })[] = []
  for (const step of steps) {
    const label = step.row.workingCountLabel
    const summary = step.row.workingSummaryLabel
    if (!label || !summary) continue
    const key = `${label.key}:${JSON.stringify(label.vars ?? {})}`
    const hit = counts.find((one) => `${one.key}:${JSON.stringify(one.vars ?? {})}` === key)
    if (hit) hit.count += 1
    else counts.push({ ...label, count: 1, summaryOne: summary.one, summaryMany: summary.many, ...(summary.vars ? { summaryVars: summary.vars } : {}) })
  }
  const action = liveStep?.row.workingLabel
  const detail = liveStep ? headDetail(liveStep) : undefined

  return {
    steps,
    entries,
    total: steps.length,
    failed,
    ...(uniform ? { face } : {}),
    ...(steps.length > 0
      ? {
          head: {
            icons: headIcons(entries),
            text: headText(entries),
            failed,
            ...(durationTotal !== undefined ? { durationMs: durationTotal } : {}),
            live: steps.some(isLiveStep),
            ...(action ? { action } : {}),
            ...(detail ? { detail } : {}),
            rail,
            counts,
          },
        }
      : {}),
  }
}

function headDetail(step: ToolStepModel): string | undefined {
  if (step.row.status !== 'input-streaming') {
    return titleTipText(step.row.title) ?? step.row.summary ?? step.row.name
  }
  const presenter = resolveToolPresenter(step.call)
  const written = { ...presenter.row(step.call), ...presenter.partial?.(step.call) }
  return titleTipText(written.title) ?? written.summary
}

const FAILED_STATUSES = new Set(['failed', 'cancelled'])

function isLiveStatus(status: ToolRowModel['status']): boolean {
  return status === 'executing' || status === 'input-streaming'
}

function isFailedStatus(status: ToolRowModel['status']): boolean {
  return FAILED_STATUSES.has(status)
}
