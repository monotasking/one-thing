const MINUTE_MS = 60_000
const SCAN_LIMIT_MS = 366 * 24 * 60 * MINUTE_MS

export interface CronField {
  readonly any: boolean
  readonly values: ReadonlySet<number>
}

export interface CronSchedule {
  readonly minute: CronField
  readonly hour: CronField
  readonly dayOfMonth: CronField
  readonly month: CronField
  readonly dayOfWeek: CronField
}

export class CronParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CronParseError'
  }
}

interface FieldRange {
  readonly name: string
  readonly min: number
  readonly max: number
  readonly weekday: boolean
}

const MINUTE_RANGE: FieldRange = { name: '分', min: 0, max: 59, weekday: false }
const HOUR_RANGE: FieldRange = { name: '时', min: 0, max: 23, weekday: false }
const DAY_OF_MONTH_RANGE: FieldRange = { name: '日', min: 1, max: 31, weekday: false }
const MONTH_RANGE: FieldRange = { name: '月', min: 1, max: 12, weekday: false }
const DAY_OF_WEEK_RANGE: FieldRange = { name: '周', min: 0, max: 7, weekday: true }

function parseNumber(text: string, range: FieldRange): number {
  if (!/^\d+$/.test(text)) throw new CronParseError(`${range.name}那一段的值不是非负整数:${text}`)
  const value = Number.parseInt(text, 10)
  if (value < range.min || value > range.max) throw new CronParseError(`${range.name}那一段的值超出 ${range.min}–${range.max}:${text}`)
  return range.weekday && value === 7 ? 0 : value
}

function parseStep(text: string | undefined, part: string, range: FieldRange): number {
  if (text === undefined) return 1
  if (!/^\d+$/.test(text) || Number.parseInt(text, 10) === 0) throw new CronParseError(`${range.name}那一段的步长不是正整数:${part}`)
  return Number.parseInt(text, 10)
}

function addValues(values: Set<number>, from: number, to: number, step: number, range: FieldRange): void {
  for (let value = from; value <= to; value += step) values.add(range.weekday && value === 7 ? 0 : value)
}

function rangeEnd(text: string | undefined, from: number, stepText: string | undefined, range: FieldRange): number {
  if (text !== undefined) return parseNumber(text, range)
  if (stepText !== undefined) return range.max
  return from
}

function parseField(raw: string, range: FieldRange): CronField {
  const parts = raw.split(',').map((part) => part.trim())
  if (parts.some((part) => part.length === 0)) throw new CronParseError(`${range.name}那一段有空项:${raw}`)
  const values = new Set<number>()
  for (const part of parts) {
    const pieces = part.split('/')
    if (pieces.length > 2) throw new CronParseError(`${range.name}那一段的步长写了不止一个 /:${part}`)
    const [span, stepText] = pieces
    const step = parseStep(stepText, part, range)
    if (span === '*') {
      addValues(values, range.min, range.max, step, range)
      continue
    }
    const bounds = span.split('-')
    if (bounds.length > 2) throw new CronParseError(`${range.name}那一段的范围写了不止一个 -:${part}`)
    const from = parseNumber(bounds[0], range)
    const to = rangeEnd(bounds[1], from, stepText, range)
    if (from <= to) {
      addValues(values, from, to, step, range)
    } else if (range.weekday) {
      addValues(values, from, range.max, step, range)
      addValues(values, range.min, to, step, range)
    } else {
      throw new CronParseError(`${range.name}那一段的范围起点大于终点:${part}`)
    }
  }
  return { any: raw.trim() === '*', values }
}

export function parseCron(expression: string): CronSchedule {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) throw new CronParseError(`cron 要写五段(分 时 日 月 周),这里是 ${expression.trim() === '' ? 0 : fields.length} 段:${expression}`)
  return {
    minute: parseField(fields[0], MINUTE_RANGE),
    hour: parseField(fields[1], HOUR_RANGE),
    dayOfMonth: parseField(fields[2], DAY_OF_MONTH_RANGE),
    month: parseField(fields[3], MONTH_RANGE),
    dayOfWeek: parseField(fields[4], DAY_OF_WEEK_RANGE),
  }
}

interface ZonedParts {
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly weekday: number
}

const FORMATTERS = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timezone: string | null): Intl.DateTimeFormat {
  const key = timezone ?? ''
  const cached = FORMATTERS.get(key)
  if (cached !== undefined) return cached
  const formatter = new Intl.DateTimeFormat('en-US', {
    ...(timezone === null ? {} : { timeZone: timezone }),
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  FORMATTERS.set(key, formatter)
  return formatter
}

function zonedParts(at: number, timezone: string | null): ZonedParts {
  const parts = formatterFor(timezone).formatToParts(new Date(at))
  const get = (type: Intl.DateTimeFormatPartTypes): number => Number.parseInt(parts.find((part) => part.type === type)?.value ?? '0', 10)
  const year = get('year')
  const month = get('month')
  const day = get('day')
  return { month, day, hour: get('hour'), minute: get('minute'), weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() }
}

function dayMatches(cron: CronSchedule, parts: ZonedParts): boolean {
  const byDayOfMonth = cron.dayOfMonth.values.has(parts.day)
  const byDayOfWeek = cron.dayOfWeek.values.has(parts.weekday)
  if (cron.dayOfMonth.any && cron.dayOfWeek.any) return true
  if (cron.dayOfMonth.any) return byDayOfWeek
  if (cron.dayOfWeek.any) return byDayOfMonth
  return byDayOfMonth || byDayOfWeek
}

function hourAndDateMatch(cron: CronSchedule, parts: ZonedParts): boolean {
  return cron.hour.values.has(parts.hour) && cron.month.values.has(parts.month) && dayMatches(cron, parts)
}

function floorToMinute(at: number): number {
  return Math.floor(at / MINUTE_MS) * MINUTE_MS
}

export function cronMatches(cron: CronSchedule, at: number, timezone: string | null): boolean {
  const parts = zonedParts(at, timezone)
  return cron.minute.values.has(parts.minute) && hourAndDateMatch(cron, parts)
}

export function currentCronAt(cron: CronSchedule, at: number, timezone: string | null): number | null {
  return cronMatches(cron, at, timezone) ? floorToMinute(at) : null
}

export function nextCronAt(cron: CronSchedule, after: number, timezone: string | null): number | null {
  const end = floorToMinute(after) + SCAN_LIMIT_MS
  let at = floorToMinute(after) + MINUTE_MS
  while (at <= end) {
    const parts = zonedParts(at, timezone)
    if (!hourAndDateMatch(cron, parts)) {
      at += (60 - parts.minute) * MINUTE_MS
      continue
    }
    if (cron.minute.values.has(parts.minute)) return at
    at += MINUTE_MS
  }
  return null
}

export function latestCronAt(cron: CronSchedule, window: { readonly after: number; readonly until: number }, timezone: string | null): number | null {
  const floor = Math.max(window.after, floorToMinute(window.until) - SCAN_LIMIT_MS)
  let at = floorToMinute(window.until)
  while (at > floor) {
    const parts = zonedParts(at, timezone)
    if (!hourAndDateMatch(cron, parts)) {
      at -= (parts.minute + 1) * MINUTE_MS
      continue
    }
    if (cron.minute.values.has(parts.minute)) return at
    at -= MINUTE_MS
  }
  return null
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date(0))
    return true
  } catch {
    return false
  }
}
