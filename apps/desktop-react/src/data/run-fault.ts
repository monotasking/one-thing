export type RunFaultKind = 'quota' | 'balance' | 'network' | 'key' | 'context' | 'model' | 'refused' | 'busy' | 'interrupted' | 'other'

export interface RunFault {
  readonly kind: RunFaultKind
  readonly message: string
  readonly providerId: string | null
  readonly resetsAt: number | null
  readonly at: number | null
  readonly size: ContextSize | null
}

export interface ContextSize {
  readonly asked: number
  readonly limit: number
}

export interface FailedRun {
  readonly message: string
  readonly name?: string | null
  readonly providerId?: string | null
  readonly at?: number | null
}

const STATUS = /返回 (\d{1,3})[::]|(?:error:|failed \()\s*(\d{3})\b/

const BY_WORDS: readonly (readonly [RunFaultKind, RegExp])[] = [
  ['interrupted', /^这一轮被打断了/],
  ['context', /maximum context length|context[_ ](length|window)|prompt is too long|input is too long|too many (input )?tokens/i],
  ['balance', /insufficient[_\s-]?(balance|credits?|funds)|credit balance is too low|run out of credits|spending-limit|arrearage|consumption budget|billing[_\s-]?(hard[_\s-]?)?limit|余额不足|欠费/i],
  ['quota', /usage[_\s-]?limit|insufficient[_\s-]?quota|exceeded[_\s-]?(your[_\s-]?)?current[_\s-]?quota|quota[_\s-]?exceeded|额度用完/i],
  ['busy', /overloaded|too many requests|rate[_\s-]?limit/i],
  ['key', /没有配置这家服务商的 API 钥匙|not logged in|failed to authenticate|authentication fails|invalid[_\s-]?(x-)?api[_\s-]?key|incorrect api key|身份验证失败/i],
  ['model', /这个模型已经不能用了|model[_ ]not[_ ]found|does not exist|no such model/i],
  ['network', /connection error|fetch failed|other side closed|^terminated$|socket hang up|ECONN|ETIMEDOUT|ENOTFOUND|network/i],
]

const BY_STATUS: Readonly<Record<number, RunFaultKind>> = {
  0: 'refused', 400: 'refused', 401: 'key', 402: 'balance', 403: 'refused', 404: 'model', 408: 'network', 413: 'context', 422: 'refused', 429: 'busy',
}

const RESETS_IN = /resets? in\s+((?:\d+\s*(?:d|h|m|s)[a-z]*\s*)+)/i
const SPAN = /(\d+)\s*([dhms])/gi
const MINUTE_MS = 60_000
const SPAN_MS: Readonly<Record<string, number>> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }

export function resetsAtOf(message: string, at: number): number | null {
  const spans = RESETS_IN.exec(message)?.[1]
  if (spans === undefined) return null
  const wait = [...spans.matchAll(SPAN)].reduce((sum, [, count, unit]) => sum + Number(count) * SPAN_MS[unit.toLowerCase()], 0)
  return wait > 0 ? (Math.ceil((at + wait) / MINUTE_MS) + 1) * MINUTE_MS : null
}

function contextSizeOf(message: string): ContextSize | null {
  const limit = /maximum context length is (\d+)/i.exec(message)?.[1]
  const asked = /requested (\d+)/i.exec(message)?.[1]
  return limit === undefined || asked === undefined ? null : { asked: Number(asked), limit: Number(limit) }
}

function kindOf(message: string): RunFaultKind {
  const said = BY_WORDS.find(([, words]) => words.test(message))
  if (said !== undefined) return said[0]
  const found = STATUS.exec(message)
  if (found === null) return 'other'
  const status = Number(found[1] ?? found[2])
  return BY_STATUS[status] ?? (status >= 500 ? 'busy' : 'other')
}

export function runFaultOf({ message, name, providerId, at }: FailedRun): RunFault {
  const kind = name === 'Interrupted' ? 'interrupted' : kindOf(message)
  return {
    kind,
    message,
    providerId: providerId ?? null,
    resetsAt: at == null || kind !== 'quota' ? null : resetsAtOf(message, at),
    at: at ?? null,
    size: kind === 'context' ? contextSizeOf(message) : null,
  }
}

const CALM: ReadonlySet<RunFaultKind> = new Set(['quota', 'balance', 'context', 'busy', 'interrupted'])

export type RunFaultTone = 'warn' | 'danger'

export const runFaultTone = (kind: RunFaultKind): RunFaultTone => (CALM.has(kind) ? 'warn' : 'danger')
