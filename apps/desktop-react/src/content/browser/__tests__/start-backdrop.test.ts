import { describe, expect, it } from 'vitest'
import { browserBodyPhase } from '../start-backdrop'

describe('browserBodyPhase', () => {
  it('空标签页(没地址、也没在加载)= start:只画起始页,不报帧', () => {
    expect(browserBodyPhase({ url: '', loading: false }, false)).toBe('start')
  })

  it('从起始页出发的第一次加载 = warming:占位格在,起始页留作底', () => {
    expect(browserBodyPhase({ url: 'https://x.test', loading: true }, false)).toBe('warming')
  })

  it('加载期间 loading 抖到 false,只要闩没翻仍是 warming', () => {
    expect(browserBodyPhase({ url: 'https://x.test', loading: false }, false)).toBe('warming')
  })

  it('成功停下来过一次 → live,之后什么行都不再画底', () => {
    expect(browserBodyPhase({ url: 'https://x.test', loading: false }, true)).toBe('live')
    expect(browserBodyPhase({ url: 'https://y.test', loading: true }, true)).toBe('live')
    expect(browserBodyPhase(undefined, true)).toBe('live')
  })

  it('row 缺席 = start(这只函数自己那一口径;叶那一侧另判,见 BrowserLeaf)', () => {
    expect(browserBodyPhase(undefined, false)).toBe('start')
  })
})
