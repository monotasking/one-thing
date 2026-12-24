import { describe, expect, it } from 'vitest'
import { translate } from '../i18n'
import type { TFn } from '../i18n'
import { clockIn, momentText, nextShort, whenText } from './automation-words'

const zh: TFn = (key, vars) => translate('zh', key, vars)
const en: TFn = (key, vars) => translate('en', key, vars)
const local = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime()
const NOW = local(12, 23, 12)
const state = { paused: false, problem: null }

describe('automation-words', () => {
  it('时间说成人话,认不出的原样给', () => {
    expect(whenText('0 9 * * 1-5', zh)).toBe('工作日 09:00')
    expect(whenText('0 10 * * 1,4', zh)).toBe('每周一、四 10:00')
    expect(whenText('0 * * * *', zh)).toBe('每小时')
    expect(whenText('0 9 1 * *', en)).toBe('Day 1 of each month, 09:00')
    expect(whenText('*/5 * * * *', zh)).toBe('*/5 * * * *')
  })

  it('哪天几点:近的说今天明天周几,远的写日期', () => {
    expect(momentText(local(12, 23, 18), NOW, zh)).toBe('今天 18:00')
    expect(momentText(local(12, 24, 9), NOW, zh)).toBe('明天 09:00')
    expect(momentText(local(12, 22, 9), NOW, zh)).toBe('昨天 09:00')
    expect(momentText(local(12, 28, 9), NOW, zh)).toBe('周一 09:00')
    expect(momentText(local(1, 30, 9) + 365 * 86_400_000, NOW, en)).toContain('30')
  })

  it('左栏行尾:今天写几点,别的写哪天,暂停和坏了都说得出', () => {
    expect(nextShort({ ...state, nextAt: local(12, 23, 18) }, NOW, zh)).toBe('18:00')
    expect(nextShort({ ...state, nextAt: local(12, 24, 9) }, NOW, zh)).toBe('明天')
    expect(nextShort({ ...state, nextAt: null, paused: true }, NOW, zh)).toBe('已暂停')
    expect(nextShort({ ...state, nextAt: null, problem: 'x' }, NOW, zh)).toBe('不会运行')
  })

  it('时间框里写了一半的不算', () => {
    expect(clockIn('07:45')).toEqual({ hour: 7, minute: 45 })
    expect(clockIn('')).toBeNull()
  })
})
