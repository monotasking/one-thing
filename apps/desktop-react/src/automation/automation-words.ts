import type { AutomationView } from '../data/automations-backend'
import type { MessageKey, TFn } from '../i18n'
import { dayDistance } from '../expose/sections'
import { planOf, sortWeekdays, type AutomationPlan, type AutomationRepeat } from './automation-plan'

export const REPEAT_LABEL: Readonly<Record<AutomationRepeat, MessageKey>> = {
  hourly: 'automation.repeat.hourly',
  daily: 'automation.repeat.daily',
  workdays: 'automation.repeat.workdays',
  weekly: 'automation.repeat.weekly',
  monthly: 'automation.repeat.monthly',
}

export const WEEKDAY_NAME: readonly MessageKey[] = ['time.weekday0', 'time.weekday1', 'time.weekday2', 'time.weekday3', 'time.weekday4', 'time.weekday5', 'time.weekday6']

export const WEEKDAY_SHORT: readonly MessageKey[] = [
  'automation.day0',
  'automation.day1',
  'automation.day2',
  'automation.day3',
  'automation.day4',
  'automation.day5',
  'automation.day6',
]

const two = (value: number) => String(value).padStart(2, '0')

export const clockText = (plan: Pick<AutomationPlan, 'hour' | 'minute'>) => `${two(plan.hour)}:${two(plan.minute)}`

export function clockIn(text: string): Pick<AutomationPlan, 'hour' | 'minute'> | null {
  const match = /^(\d{2}):(\d{2})/.exec(text)
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null
}

export function planText(plan: AutomationPlan, t: TFn): string {
  const time = clockText(plan)
  if (plan.repeat === 'hourly') return plan.minute === 0 ? t('automation.repeat.hourly') : t('automation.when.hourly', { minute: two(plan.minute) })
  if (plan.repeat === 'daily') return t('automation.when.daily', { time })
  if (plan.repeat === 'workdays') return t('automation.when.workdays', { time })
  if (plan.repeat === 'monthly') return t('automation.when.monthly', { day: plan.monthday, time })
  const days = sortWeekdays(plan.weekdays).map((day) => t(WEEKDAY_SHORT[day]!)).join(t('automation.daySeparator'))
  return t('automation.when.weekly', { days, time })
}

export function whenText(cron: string, t: TFn): string {
  const plan = planOf(cron)
  return plan ? planText(plan, t) : cron
}

export function dayText(at: number, now: number, t: TFn): string {
  const ahead = -dayDistance(at, now)
  const date = new Date(at)
  if (ahead === 0) return t('time.today')
  if (ahead === 1) return t('time.tomorrow')
  if (ahead === -1) return t('time.yesterday')
  if (ahead > 1 && ahead < 7) return t(WEEKDAY_NAME[date.getDay()]!)
  return t('time.date', { month: date.getMonth() + 1, day: date.getDate() })
}

export function momentText(at: number, now: number, t: TFn): string {
  const date = new Date(at)
  return t('time.dayClock', { day: dayText(at, now, t), time: clockText({ hour: date.getHours(), minute: date.getMinutes() }) })
}

export function nextShort(automation: Pick<AutomationView, 'nextAt' | 'paused' | 'problem'>, now: number, t: TFn): string {
  if (automation.paused) return t('automation.paused')
  if (automation.nextAt === null) return automation.problem ? t('automation.stopped') : ''
  if (dayDistance(automation.nextAt, now) !== 0) return dayText(automation.nextAt, now, t)
  const date = new Date(automation.nextAt)
  return clockText({ hour: date.getHours(), minute: date.getMinutes() })
}
