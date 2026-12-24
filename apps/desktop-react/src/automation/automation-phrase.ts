import { DEFAULT_PLAN, LAST_SAFE_MONTHDAY, sortWeekdays, type AutomationPlan } from './automation-plan'

export interface WhenPhrase {
  readonly plan: AutomationPlan
  readonly start: number
  readonly end: number
}

type Repeating = Pick<AutomationPlan, 'repeat'> & Partial<AutomationPlan>

interface Clock {
  readonly hour: number
  readonly minute: number
  readonly length: number
}

interface Reading {
  readonly pattern: RegExp
  readonly repeatOf: (match: RegExpMatchArray) => Repeating | null
  readonly clockAt: (rest: string, repeating: Repeating) => Clock | null
  readonly describesNoun: (rest: string) => boolean
}

const ZH_DAYS = '日一二三四五六'
const ZH_DAY = '[一二三四五六日天]'
const ZH_WEEK = '(?:周|星期|礼拜)'

const zhDay = (text: string) => ZH_DAYS.indexOf(text === '天' ? '日' : text)

function weekly(days: readonly number[]): Repeating | null {
  const weekdays = sortWeekdays(days)
  if (weekdays.length === 0) return null
  if (weekdays.length === 7) return { repeat: 'daily' }
  return weekdays.join() === '1,2,3,4,5' ? { repeat: 'workdays' } : { repeat: 'weekly', weekdays }
}

function dayRange(from: number, to: number): number[] {
  const days = [from]
  for (let day = from; day !== to; ) {
    day = (day + 1) % 7
    days.push(day)
  }
  return days
}

function monthly(day: number): Repeating | null {
  return day >= 1 && day <= LAST_SAFE_MONTHDAY ? { repeat: 'monthly', monthday: day } : null
}

const ZH_REPEAT = new RegExp(
  [
    '(?<lead>以后\\s*)?(?:',
    '(?<hour>每个?小时)',
    '|(?<work>每个?工作日|工作日)',
    '|(?<weekend>每个?周末)',
    `|每个?${ZH_WEEK}\\s*(?:(?<from>${ZH_DAY})\\s*(?:到|至|-|~)\\s*${ZH_WEEK}?(?<to>${ZH_DAY})|(?<days>${ZH_DAY}(?:\\s*[、和跟,\uFF0C]?\\s*${ZH_WEEK}?${ZH_DAY})*))?`,
    '|每个?月\\s*(?<monthday>\\d{1,2})\\s*[号日]',
    '|(?<day>每天|每日|天天)',
    ')',
  ].join(''),
  'g',
)

function zhRepeat(match: RegExpMatchArray): Repeating | null {
  const found = match.groups ?? {}
  if (found.hour) return { repeat: 'hourly' }
  if (found.work) return { repeat: 'workdays' }
  if (found.weekend) return weekly([6, 0])
  if (found.monthday) return monthly(Number(found.monthday))
  if (found.day) return { repeat: 'daily' }
  if (found.from && found.to) return weekly(dayRange(zhDay(found.from), zhDay(found.to)))
  if (found.days) return weekly([...found.days].map(zhDay).filter((day) => day >= 0))
  return weekly([1])
}

const ZH_CLOCK = /^[\s,\uFF0C的]*(?:在\s*)?(早上|早晨|上午|中午|下午|傍晚|晚上|夜里|凌晨)?\s*(?:(\d{1,2}|二十[一二三]?|十[一二三四五六七八九]?|[零一二两三四五六七八九])\s*(?:点钟?|[:\uFF1A时])\s*(半|一刻|三刻|\d{1,2}(?:\s*分)?)?)?/
const ZH_PERIOD_HOUR: Readonly<Record<string, number>> = { 早上: 9, 早晨: 9, 上午: 10, 中午: 12, 下午: 14, 傍晚: 18, 晚上: 20, 夜里: 22, 凌晨: 1 }
const ZH_AFTERNOON = new Set(['下午', '傍晚', '晚上', '夜里'])
const ZH_DIGITS = '零一二三四五六七八九'

function zhNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text)
  if (text === '两') return 2
  const [tens, ones] = text.includes('十') ? text.split('十') : ['', text]
  const ten = text.includes('十') ? (tens ? ZH_DIGITS.indexOf(tens) : 1) * 10 : 0
  return ten + (ones ? ZH_DIGITS.indexOf(ones) : 0)
}

function zhHour(hour: number, period: string | undefined): number {
  if (period && ZH_AFTERNOON.has(period)) {
    if (hour === 12) return period === '下午' ? 12 : 0
    return hour < 12 ? hour + 12 : hour
  }
  if (period === '中午' && hour < 4) return hour + 12
  return period === '凌晨' && hour === 12 ? 0 : hour
}

const ZH_MINUTES: Readonly<Record<string, number>> = { 半: 30, 一刻: 15, 三刻: 45 }

function zhClock(rest: string): Clock | null {
  const match = ZH_CLOCK.exec(rest)
  if (!match || (!match[1] && !match[2])) return null
  const period = match[1]
  if (!match[2]) return { hour: ZH_PERIOD_HOUR[period!]!, minute: 0, length: match[0].trimEnd().length }
  const hour = zhHour(zhNumber(match[2]), period)
  const minute = match[3] ? (ZH_MINUTES[match[3]] ?? Number.parseInt(match[3], 10)) : 0
  return hour < 24 && minute < 60 ? { hour, minute, length: match[0].trimEnd().length } : null
}

const EN_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const EN_DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?'
const EN_REPEAT = new RegExp(
  [
    '\\b(?:',
    '(?<hour>every hour|hourly)',
    '|(?<work>every (?:weekday|workday)|(?:on )?weekdays)',
    '|(?<weekend>every weekend)',
    `|every (?<days>${EN_DAY}(?:\\s*(?:,|and|&)+\\s*${EN_DAY})*)`,
    '|(?:every month|monthly) on the (?<monthday>\\d{1,2})(?:st|nd|rd|th)?',
    '|(?<week>every week|weekly)',
    '|(?<day>every ?day|daily)',
    ')\\b',
  ].join(''),
  'gi',
)

function enRepeat(match: RegExpMatchArray): Repeating | null {
  const found = match.groups ?? {}
  if (found.hour) return { repeat: 'hourly' }
  if (found.work) return { repeat: 'workdays' }
  if (found.weekend) return weekly([6, 0])
  if (found.monthday) return monthly(Number(found.monthday))
  if (found.day) return { repeat: 'daily' }
  if (found.days) return weekly((found.days.toLowerCase().match(new RegExp(EN_DAY, 'g')) ?? []).map((one) => EN_DAYS.indexOf(one.slice(0, 3))))
  return weekly([1])
}

const EN_CLOCK = /^\s*,?\s*at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i

function enClock(rest: string): Clock | null {
  const match = EN_CLOCK.exec(rest)
  if (!match) return null
  const half = match[3]?.toLowerCase()
  const said = Number(match[1])
  const hour = half ? (said % 12) + (half === 'pm' ? 12 : 0) : said
  const minute = Number(match[2] ?? 0)
  return hour < 24 && minute < 60 ? { hour, minute, length: match[0].length } : null
}

const READINGS: readonly Reading[] = [
  { pattern: ZH_REPEAT, repeatOf: zhRepeat, clockAt: zhClock, describesNoun: (rest) => /^\s*的/.test(rest) },
  { pattern: EN_REPEAT, repeatOf: enRepeat, clockAt: enClock, describesNoun: () => false },
]

function phrasesOf(text: string, reading: Reading): Array<WhenPhrase & { readonly timed: boolean }> {
  const phrases: Array<WhenPhrase & { readonly timed: boolean }> = []
  for (const match of text.matchAll(reading.pattern)) {
    const repeating = reading.repeatOf(match)
    if (!repeating) continue
    const start = match.index
    const end = start + match[0].length
    const rest = text.slice(end)
    const clock = repeating.repeat === 'hourly' ? null : reading.clockAt(rest, repeating)
    if (!clock && reading.describesNoun(rest)) continue
    phrases.push({
      plan: { ...DEFAULT_PLAN, ...repeating, ...(clock ? { hour: clock.hour, minute: clock.minute } : {}) },
      start,
      end: end + (clock?.length ?? 0),
      timed: clock !== null,
    })
  }
  return phrases
}

export function findWhen(text: string): WhenPhrase | null {
  const phrases = READINGS.flatMap((reading) => phrasesOf(text, reading)).sort((a, b) => a.start - b.start)
  const best = phrases.find((phrase) => phrase.timed) ?? phrases[0]
  return best ? { plan: best.plan, start: best.start, end: best.end } : null
}

const EDGE = /^[\s,\uFF0C、。.;\uFF1B:\uFF1A的]+|[\s,\uFF0C、;\uFF1B:\uFF1A]+$/g

export function withoutWhen(text: string, phrase: Pick<WhenPhrase, 'start' | 'end'> | null): string {
  if (!phrase) return text.trim()
  const before = text.slice(0, phrase.start).replace(/[\s,\uFF0C、]+$/, '')
  const after = text.slice(phrase.end).replace(EDGE, '')
  if (!before.trim()) return after
  if (!after) return before.trim()
  return `${before.trim()}${/[a-z0-9]$/i.test(before) ? ' ' : /[。.!\uFF01?\uFF1F]$/.test(before) ? '' : '\uFF0C'}${after}`
}
