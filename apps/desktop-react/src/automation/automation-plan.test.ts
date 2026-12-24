import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN, cronOf, nextRuns, planOf, planReady, type AutomationPlan } from './automation-plan'

const plan = (part: Partial<AutomationPlan>): AutomationPlan => ({ ...DEFAULT_PLAN, ...part })
const local = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime()
const WEDNESDAY_NOON = local(12, 23, 12)

describe('automation-plan', () => {
  it('五种重复都能写成 cron 再读回来', () => {
    const cases: Array<[AutomationPlan, string]> = [
      [plan({ repeat: 'hourly', minute: 15 }), '15 * * * *'],
      [plan({ repeat: 'daily', hour: 7, minute: 30 }), '30 7 * * *'],
      [plan({ repeat: 'workdays' }), '0 9 * * 1-5'],
      [plan({ repeat: 'weekly', weekdays: [1, 4, 0] }), '0 9 * * 0,1,4'],
      [plan({ repeat: 'monthly', monthday: 28 }), '0 9 28 * *'],
    ]
    for (const [one, cron] of cases) {
      expect(cronOf(one)).toBe(cron)
      expect(cronOf(planOf(cron)!)).toBe(cron)
      expect(planOf(cron)!.repeat).toBe(one.repeat)
    }
  })

  it('别处写来的等价写法认得出,认不出的答 null', () => {
    expect(planOf('0 9 * * 1,2,3,4,5')?.repeat).toBe('workdays')
    expect(planOf('0 9 * * 0-6')?.repeat).toBe('daily')
    expect(planOf('0 9 * * 7')?.weekdays).toEqual([0])
    for (const cron of ['*/5 * * * *', '0 9 31 * *', '0 9 1 1 *', '0 9 1 * 1', '0 9', '0 25 * * *']) expect(planOf(cron)).toBeNull()
  })

  it('一天都没选的每周不算选好,也排不出下次', () => {
    const none = plan({ repeat: 'weekly', weekdays: [] })
    expect(planReady(none)).toBe(false)
    expect(nextRuns(none, WEDNESDAY_NOON, 3)).toEqual([])
  })

  it('接下来几次:今天过了就从下一个合适的日子起', () => {
    expect(nextRuns(plan({ repeat: 'workdays' }), WEDNESDAY_NOON, 3)).toEqual([local(12, 24, 9), local(12, 25, 9), local(12, 28, 9)])
    expect(nextRuns(plan({ repeat: 'weekly', weekdays: [3], hour: 18 }), WEDNESDAY_NOON, 2)).toEqual([local(12, 23, 18), local(12, 30, 18)])
    expect(nextRuns(plan({ repeat: 'hourly', minute: 0 }), WEDNESDAY_NOON, 2)).toEqual([local(12, 23, 13), local(12, 23, 14)])
    expect(nextRuns(plan({ repeat: 'monthly', monthday: 24 }), WEDNESDAY_NOON, 1)).toEqual([local(12, 24, 9)])
  })
})
