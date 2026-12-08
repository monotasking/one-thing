import type {
  AskAnswer,
  AskQuestion,
  AskSpec,
  AttStackLayout,
  Attachment,
  CommandSpec,
} from './types'
import type { ThinkingEffort } from '@shared/ipc/providers'
import type { ProviderGroup } from '../data/models-source'
import type { ThinkingRung } from '../providers/store'
import type { MessageKey } from '../i18n'
import { layoutCardStack } from '../ui/card-stack'
import type { CardStackGeometry } from '../ui/card-stack'



export function isTypingTarget(el: Element | null | undefined): boolean {
  if (!el) return false
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return true
  if ((el as Partial<HTMLElement>).isContentEditable === true) return true
  return el.getAttribute('contenteditable') === 'true'
}

export function matchFiles<T extends string | { label: string }>(
  files: readonly T[],
  query: string,
): T[] {
  return files.filter((f) => (typeof f === 'string' ? f : f.label).includes(query))
}

export function matchCommands<T extends CommandSpec & { usage?: string }>(
  cmds: readonly T[],
  query: string,
): T[] {
  const q = query.toLowerCase()
  if (!q) return [...cmds]
  const byName: T[] = []
  const byText: T[] = []
  for (const c of cmds) {
    if (c.name.slice(1).toLowerCase().startsWith(q)) byName.push(c)
    else if (`${c.desc} ${c.usage ?? ''}`.toLowerCase().includes(q)) byText.push(c)
  }
  return [...byName, ...byText]
}




export function initAskAnswers(spec: AskSpec): AskAnswer[] {
  return spec.questions.map(() => null)
}

export function isAskAnswered(ans: AskAnswer | undefined): boolean {
  if (ans === null || ans === undefined) return false
  if (Array.isArray(ans)) return ans.length > 0
  return true
}

export function askAnsweredCount(answers: readonly AskAnswer[]): number {
  return answers.filter((a) => isAskAnswered(a)).length
}

export function askAllAnswered(spec: AskSpec, answers: readonly AskAnswer[]): boolean {
  return askAnsweredCount(answers) === spec.questions.length
}

export function toggleAskOption(
  spec: AskSpec,
  answers: readonly AskAnswer[],
  idx: number,
  optIndex: number,
): AskAnswer[] {
  const question = spec.questions[idx]
  if (!question) return [...answers]
  const next = [...answers]
  if (question.multi) {
    const arr = Array.isArray(answers[idx]) ? [...(answers[idx] as number[])] : []
    const at = arr.indexOf(optIndex)
    if (at >= 0) arr.splice(at, 1)
    else arr.push(optIndex)
    next[idx] = arr
  } else {
    const label = question.opts[optIndex]?.l
    next[idx] = answers[idx] === label ? null : (label ?? null)
  }
  return next
}

export function setAskCustomAnswer(
  answers: readonly AskAnswer[],
  idx: number,
  text: string,
): AskAnswer[] {
  const next = [...answers]
  next[idx] = text.trim() || null
  return next
}

export function isCustomAnswer(question: AskQuestion, ans: AskAnswer | undefined): boolean {
  return typeof ans === 'string' && !question.opts.some((o) => o.l === ans)
}

export function moveAskIndex(idx: number, delta: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(idx + delta, count - 1))
}

export function askAnswerText(
  question: AskQuestion,
  ans: AskAnswer | undefined,
  joiner: string,
): string {
  if (Array.isArray(ans)) return ans.map((i) => question.opts[i]?.l ?? '').join(joiner)
  return typeof ans === 'string' ? ans : ''
}

export function askMaxRows(spec: AskSpec): number {
  return Math.max(1, ...spec.questions.map((q) => q.opts.length + (q.allowFreeText === false ? 0 : 1)))
}


export const ATT_PHOTO_W = 76
export const ATT_DOC_W = 132
export const ATT_GAP = 10
export const ATT_INSET = 6
export const ATT_OFFSET = 7
export const ATT_ROTATE = 3
export const ATT_SLACK = 12
export const ATT_VISIBLE = 3

export function fileExt(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot < 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toUpperCase().slice(0, 4)
}

export function attachmentWidth(a: Attachment): number {
  return a.url ? ATT_PHOTO_W : ATT_DOC_W
}

export const ATT_STACK_GEOMETRY: CardStackGeometry = {
  visible: ATT_VISIBLE,
  inset: ATT_INSET,
  offset: ATT_OFFSET,
  rotate: ATT_ROTATE,
  gap: ATT_GAP,
  slack: ATT_SLACK,
}

export function layoutAttachments(atts: readonly Attachment[], open: boolean): AttStackLayout {
  return layoutCardStack(
    atts.map((a) => ({ id: a.id, width: attachmentWidth(a) })),
    open,
    ATT_STACK_GEOMETRY,
  )
}


export function filterProviders(groups: readonly ProviderGroup[], query: string): ProviderGroup[] {
  const kw = query.trim().toLowerCase()
  return groups
    .map((g) => ({
      ...g,
      models: g.models.filter(
        (m) =>
          !kw || m.model.toLowerCase().includes(kw) || g.provider.toLowerCase().includes(kw),
      ),
    }))
    .filter((g) => g.models.length > 0)
}

export const THINKING_LABEL_KEY: Record<ThinkingRung, MessageKey> = {
  off: 'composer.thinkOff',
  on: 'composer.thinkOn',
  minimal: 'composer.thinkMinimal',
  low: 'composer.thinkLow',
  medium: 'composer.thinkMedium',
  high: 'composer.thinkHigh',
  xhigh: 'composer.thinkXhigh',
  max: 'composer.thinkMax',
}

export function thinkingLabel(t: (key: MessageKey) => string, rung: ThinkingRung,
  labels?: Partial<Record<ThinkingEffort, string>>): string {
  return (rung !== 'on' && rung !== 'off' && labels?.[rung]?.trim()) || t(THINKING_LABEL_KEY[rung])
}

export function thinkingRungOf(state: {
  supported: boolean
  on: boolean
  level: ThinkingEffort | null
}): ThinkingRung | null {
  if (!state.supported) return null
  if (!state.on) return 'off'
  return state.level ?? 'on'
}


export function ringDash(pct: number, radius: number): string {
  const c = 2 * Math.PI * radius
  const on = (c * Math.max(0, Math.min(100, pct))) / 100
  return `${on.toFixed(1)} ${c.toFixed(1)}`
}

export function ringUnknownDash(radius: number): string {
  const segment = (2 * Math.PI * radius) / 16
  return `${segment.toFixed(1)} ${segment.toFixed(1)}`
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0.00'
  if (value >= 1) return value.toFixed(2)
  const raw = value.toFixed(4).replace(/0+$/, '')
  const decimals = raw.split('.')[1] ?? ''
  return decimals.length < 2 ? value.toFixed(2) : raw
}

export function percent(used: number, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null
  return Math.min(100, Math.round((used / total) * 100))
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}
