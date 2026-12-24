import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN } from './automation-plan'
import { EMPTY_SENTENCE, pickWhen, readSentence, sentenceReady, typeInto } from './automation-draft'

const friday = { ...DEFAULT_PLAN, repeat: 'weekly' as const, weekdays: [5] }

describe('automation-draft', () => {
  it('写在话里的时间就用它,交出去的话不带时间', () => {
    const reading = readSentence(typeInto(EMPTY_SENTENCE, '每天早上 8 点总结昨天的提交'))
    expect(reading).toMatchObject({ plan: { repeat: 'daily', hour: 8 }, what: '总结昨天的提交' })
    expect(sentenceReady(reading)).toBe(true)
  })

  it('手动选了时间,话里那一截就去掉', () => {
    const picked = pickWhen(typeInto(EMPTY_SENTENCE, '每天早上 8 点总结昨天的提交'), friday)
    expect(picked).toEqual({ text: '总结昨天的提交', picked: friday })
    expect(readSentence(picked).phrase).toBeNull()
  })

  it('选过之后接着打字不丢选的时间,话里又写了时间就听话里的', () => {
    const picked = pickWhen(typeInto(EMPTY_SENTENCE, '总结'), friday)
    expect(typeInto(picked, '总结昨天').picked).toBe(friday)
    expect(readSentence(typeInto(picked, '每天总结昨天')).plan?.repeat).toBe('daily')
  })

  it('没时间、没写做什么、一天都没选,都不能建', () => {
    expect(sentenceReady(readSentence({ text: '总结昨天的提交', picked: null }))).toBe(false)
    expect(sentenceReady(readSentence({ text: '每天早上 8 点', picked: null }))).toBe(false)
    expect(sentenceReady(readSentence({ text: '总结', picked: { ...friday, weekdays: [] } }))).toBe(false)
  })
})
