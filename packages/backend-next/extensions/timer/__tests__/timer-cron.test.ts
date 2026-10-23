import { describe, expect, it } from 'vitest'
import { CronParseError, cronMatches, currentCronAt, isValidTimezone, latestCronAt, nextCronAt, parseCron, type CronSchedule } from '../timer-cron.js'

const MINUTE = 60_000

function bruteNext(cron: CronSchedule, after: number, timezone: string | null, limitMinutes: number): number | null {
  for (let at = Math.floor(after / MINUTE) * MINUTE + MINUTE, i = 0; i < limitMinutes; at += MINUTE, i++) {
    if (cronMatches(cron, at, timezone)) return at
  }
  return null
}

function bruteLatest(cron: CronSchedule, after: number, until: number, timezone: string | null): number | null {
  for (let at = Math.floor(until / MINUTE) * MINUTE; at > after; at -= MINUTE) {
    if (cronMatches(cron, at, timezone)) return at
  }
  return null
}

describe('cron 纯函数(抄自旧 scheduler-cron.ts)', () => {
  it('只认五段 cron:合法的解析得了,少一段、超范围的抛 CronParseError', () => {
    expect(() => parseCron('0 3 * * *')).not.toThrow()
    expect(() => parseCron('*/15 9-17 * * 1-5')).not.toThrow()
    expect(() => parseCron('0 3 * *')).toThrow(/五段/)
    expect(() => parseCron('61 3 * * *')).toThrow(/超出 0–59/)
    expect(() => parseCron('0 3 * *')).toThrow(CronParseError)
  })

  it('按时区匹配当前这一分钟,并算出下一次到点', () => {
    const cron = parseCron('0 3 * * *')
    const date = Date.parse('2026-05-16T19:00:30.000Z')
    expect(cronMatches(cron, date, 'Asia/Shanghai')).toBe(true)
    expect(currentCronAt(cron, date, 'Asia/Shanghai')).toBe(Date.parse('2026-05-16T19:00:00.000Z'))
    expect(nextCronAt(cron, date, 'Asia/Shanghai')).toBe(Date.parse('2026-05-17T19:00:00.000Z'))
  })

  it('认得 IANA 时区', () => {
    expect(isValidTimezone('Asia/Shanghai')).toBe(true)
    expect(isValidTimezone('Not/AZone')).toBe(false)
  })

  it('写法:不是数、空项、多个 /、起点大于终点都抛;周的 7 当 0、周可以跨周末绕回(5-1);单个数带步长从它数到上限(5/20 = 5、25、45)', () => {
    for (const bad of ['a * * * *', '1,,2 * * * *', '*/5/2 * * * *', '30-10 * * * *', '* * * 13 *', '*/0 * * * *', '']) expect(() => parseCron(bad), bad).toThrow(CronParseError)
    expect([...parseCron('0 0 * * 7').dayOfWeek.values]).toEqual([0])
    expect([...parseCron('0 0 * * 5-1').dayOfWeek.values].sort()).toEqual([0, 1, 5, 6])
    expect([...parseCron('5/20 * * * *').minute.values]).toEqual([5, 25, 45])
    expect(parseCron('* * * * *').dayOfMonth.any).toBe(true)
    expect(parseCron('*/1 * * * *').minute.any).toBe(false)
  })

  it('日与周都写了的时候任一命中就算(cron 的老规矩),只写一个就只看那一个', () => {
    const both = parseCron('0 9 13 * 5')
    expect(cronMatches(both, Date.parse('2026-11-13T09:00:00Z'), 'UTC')).toBe(true)
    expect(cronMatches(both, Date.parse('2026-11-20T09:00:00Z'), 'UTC')).toBe(true)
    expect(cronMatches(both, Date.parse('2026-11-19T09:00:00Z'), 'UTC')).toBe(false)
    expect(cronMatches(parseCron('0 9 * * 5'), Date.parse('2026-11-13T09:00:00Z'), 'UTC')).toBe(true)
    expect(cronMatches(parseCron('0 9 13 * *'), Date.parse('2026-11-20T09:00:00Z'), 'UTC')).toBe(false)
  })

  it('nextCronAt 严格在 after 那一分钟之后;latestCronAt 答 (after, until] 里最近的到点,没有答 null', () => {
    const five = parseCron('*/5 * * * *')
    const at = Date.parse('2026-10-18T03:05:00Z')
    expect(nextCronAt(five, at, 'UTC')).toBe(Date.parse('2026-10-18T03:10:00Z'))
    expect(nextCronAt(five, at + 30_000, 'UTC')).toBe(Date.parse('2026-10-18T03:10:00Z'))
    expect(latestCronAt(five, { after: at, until: Date.parse('2026-10-18T03:17:59Z') }, 'UTC')).toBe(Date.parse('2026-10-18T03:15:00Z'))
    expect(latestCronAt(five, { after: at, until: Date.parse('2026-10-18T03:09:59Z') }, 'UTC')).toBeNull()
    expect(latestCronAt(five, { after: at - 1, until: at }, 'UTC')).toBe(at)
  })

  it('一年内不会到点的(2 月 30 日)答 null,而且不慢', () => {
    const never = parseCron('0 0 30 2 *')
    const started = performance.now()
    expect(nextCronAt(never, Date.parse('2026-10-18T00:00:00Z'), 'UTC')).toBeNull()
    expect(latestCronAt(never, { after: 0, until: Date.parse('2026-10-18T00:00:00Z') }, 'UTC')).toBeNull()
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('夏令时:纽约 3 月 8 日没有 2:30,那天跳过;按整点跳着找的结果与逐分钟扫的一样(含半点与 45 分时区、豪勋爵岛的半小时夏令时)', () => {
    expect(nextCronAt(parseCron('30 2 * * *'), Date.parse('2026-03-07T12:00:00Z'), 'America/New_York')).toBe(Date.parse('2026-03-09T06:30:00Z'))
    const expressions = ['30 2 * * *', '*/7 1-3 * * *', '0 0 1 * *', '15 */6 * * 1-5', '45 23 * * 0', '0,30 2 8 3 *']
    const zones = ['UTC', 'America/New_York', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Lord_Howe', null]
    const starts = [Date.parse('2026-03-07T00:00:00Z'), Date.parse('2026-04-04T13:17:00Z'), Date.parse('2026-10-31T22:59:00Z')]
    for (const expression of expressions) {
      const cron = parseCron(expression)
      for (const zone of zones) {
        for (const start of starts) {
          const label = `${expression} @ ${zone ?? '本机'} from ${new Date(start).toISOString()}`
          const brute = bruteNext(cron, start, zone, 10 * 24 * 60)
          if (brute !== null) expect(nextCronAt(cron, start, zone), label).toBe(brute)
          const until = start + 3 * 24 * 60 * MINUTE
          expect(latestCronAt(cron, { after: start, until }, zone), label).toBe(bruteLatest(cron, start, until, zone))
        }
      }
    }
  }, 30_000)
})
