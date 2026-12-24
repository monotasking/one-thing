import { describe, expect, it } from 'vitest'
import { cronOf } from './automation-plan'
import { findWhen, withoutWhen } from './automation-phrase'

const COMMA = '\uFF0C'
const read = (text: string) => {
  const phrase = findWhen(text)
  return phrase ? [cronOf(phrase.plan), withoutWhen(text, phrase)] : null
}

describe('automation-phrase', () => {
  it.each([
    [`每个工作日早上 9 点${COMMA}总结昨天的提交`, '0 9 * * 1-5', '总结昨天的提交'],
    [`每周五下午 6 点${COMMA}把这周的会话整理成周报`, '0 18 * * 5', '把这周的会话整理成周报'],
    [`每周一和周四上午 10 点${COMMA}看看有没有该升的依赖`, '0 10 * * 1,4', '看看有没有该升的依赖'],
    ['每天晚上十点半提醒我写日记', '30 22 * * *', '提醒我写日记'],
    ['每月 1 号早上看账单', '0 9 1 * *', '看账单'],
    ['每小时看一下构建有没有红', '0 * * * *', '看一下构建有没有红'],
    [`周报${COMMA}每周一`, '0 9 * * 1', '周报'],
    ['每周一到周三 8:15 跑测试', '15 8 * * 1,2,3', '跑测试'],
    ['Every weekday at 9am, summarize commits', '0 9 * * 1-5', 'summarize commits'],
    ['Check deps every Monday and Thursday at 10:30 pm', '30 22 * * 1,4', 'Check deps'],
  ])('%s', (text, cron, what) => {
    expect(read(text)).toEqual([cron, what])
  })

  it('没写多久一次就认不出;「每天的」是在形容别的东西,不是时间', () => {
    for (const text of ['总结昨天的提交', '整理每天的日报', '明天 9 点提醒我', '']) {
      expect(findWhen(text)).toBeNull()
    }
  })

  it('有两处像时间的,写了钟点的那处算', () => {
    expect(read(`把每周的数据汇总${COMMA}每天早上 8 点发我`)?.[0]).toBe('0 8 * * *')
  })
})
