import { describe, expect, it } from 'vitest'
import { findReadout } from '../find-readout'

describe('findReadout', () => {
  it('没词 → 整格不画', () => {
    expect(findReadout({ query: '', ordinal: 0, total: 0 })).toBeNull()
    expect(findReadout({ query: '', ordinal: 3, total: 17 })).toBeNull()
  })

  it('有词、零命中 →「0」(不变红、不抖、不弹东西)', () => {
    expect(findReadout({ query: 'x', ordinal: 0, total: 0 })).toBe('0')
  })

  it('序号不知道 → 只报总数,不编一个序号出来', () => {
    expect(findReadout({ query: 'x', ordinal: 0, total: 9 })).toBe('9')
    expect(findReadout({ query: 'x', ordinal: -1 + 1, total: 9 })).toBe('9')
  })

  it('序号知道 →「第几 / 共几」', () => {
    expect(findReadout({ query: 'x', ordinal: 3, total: 17 })).toBe('3/17')
  })
})
