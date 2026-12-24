export type AutomationRepeat = 'hourly' | 'daily' | 'workdays' | 'weekly' | 'monthly'

export const AUTOMATION_REPEATS: readonly AutomationRepeat[] = ['hourly', 'daily', 'workdays', 'weekly', 'monthly']

export const WEEK_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0]

export const LAST_SAFE_MONTHDAY = 28

export interface AutomationPlan {
  readonly repeat: AutomationRepeat
  readonly hour: number
  readonly minute: number
  readonly weekdays: readonly number[]
  readonly monthday: number
}

export const DEFAULT_PLAN: AutomationPlan = { repeat: 'workdays', hour: 9, minute: 0, weekdays: [1], monthday: 1 }

export function sortWeekdays(days: Iterable<number>): number[] {
  const picked = new Set(days)
  return WEEK_ORDER.filter((day) => picked.has(day))
}

export function planReady(plan: AutomationPlan): boolean {
  return plan.repeat !== 'weekly' || plan.weekdays.length > 0
}

export function cronOf(plan: AutomationPlan): string {
  const { minute, hour } = plan
  if (plan.repeat === 'hourly') return `${minute} * * * *`
  if (plan.repeat === 'daily') return `${minute} ${hour} * * *`
  if (plan.repeat === 'workdays') return `${minute} ${hour} * * 1-5`
  if (plan.repeat === 'weekly') return `${minute} ${hour} * * ${[...plan.weekdays].sort((a, b) => a - b).join(',')}`
  return `${minute} ${hour} ${plan.monthday} * *`
}

function numberIn(field: string, min: number, max: number): number | null {
  if (!/^\d{1,2}$/.test(field)) return null
  const value = Number(field)
  return value >= min && value <= max ? value : null
}

function weekdaysIn(field: string): number[] | null {
  const days = new Set<number>()
  for (const part of field.split(',')) {
    const [from, to = from] = part.split('-').map((one) => numberIn(one, 0, 7))
    if (from === null || from === undefined || to === null || to === undefined || to < from) return null
    for (let day = from; day <= to; day += 1) days.add(day % 7)
  }
  return sortWeekdays(days)
}

const isWorkweek = (days: readonly number[]) => days.join() === '1,2,3,4,5'

export function planOf(cron: string): AutomationPlan | null {
  const fields = cron.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [minuteField, hourField, dayField, monthField, weekField] = fields as [string, string, string, string, string]
  const minute = numberIn(minuteField, 0, 59)
  if (minute === null || monthField !== '*') return null
  if (hourField === '*') return dayField === '*' && weekField === '*' ? { ...DEFAULT_PLAN, repeat: 'hourly', minute } : null
  const hour = numberIn(hourField, 0, 23)
  if (hour === null) return null
  const at = { ...DEFAULT_PLAN, hour, minute }
  if (dayField === '*' && weekField === '*') return { ...at, repeat: 'daily' }
  if (weekField === '*') {
    const monthday = numberIn(dayField, 1, LAST_SAFE_MONTHDAY)
    return monthday === null ? null : { ...at, repeat: 'monthly', monthday }
  }
  if (dayField !== '*') return null
  const weekdays = weekdaysIn(weekField)
  if (weekdays === null) return null
  if (weekdays.length === 7) return { ...at, repeat: 'daily' }
  return isWorkweek(weekdays) ? { ...at, repeat: 'workdays' } : { ...at, repeat: 'weekly', weekdays }
}

function runsOn(plan: AutomationPlan, date: Date): boolean {
  const day = date.getDay()
  if (plan.repeat === 'workdays') return day > 0 && day < 6
  if (plan.repeat === 'weekly') return plan.weekdays.includes(day)
  if (plan.repeat === 'monthly') return date.getDate() === plan.monthday
  return true
}

const DAYS_AHEAD = 100

export function nextRuns(plan: AutomationPlan, from: number, count: number): number[] {
  const runs: number[] = []
  if (!planReady(plan)) return runs
  const date = new Date(from)
  if (plan.repeat === 'hourly') {
    date.setMinutes(plan.minute, 0, 0)
    while (runs.length < count) {
      if (date.getTime() > from) runs.push(date.getTime())
      date.setHours(date.getHours() + 1)
    }
    return runs
  }
  for (let ahead = 0; ahead < DAYS_AHEAD && runs.length < count; ahead += 1) {
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + ahead, plan.hour, plan.minute)
    if (day.getTime() > from && runsOn(plan, day)) runs.push(day.getTime())
  }
  return runs
}
