import { describe, expect, it } from 'vitest'
import { scrollToShow, VIRTUAL_BUFFER_ROWS, virtualRange } from '../virtual-range'

describe('virtualRange', () => {
  it('没有行就什么都不画', () => {
    expect(virtualRange(0, 28, 0, 400)).toEqual({ start: 0, end: 0 })
  })

  it('只画视口附近的行', () => {
    const range = virtualRange(5000, 28, 2800, 280)
    expect(range).toEqual({ start: 100 - VIRTUAL_BUFFER_ROWS, end: 100 + 10 + 1 + VIRTUAL_BUFFER_ROWS })
  })

  it('滚过头时仍落在列表里', () => {
    expect(virtualRange(5, 28, 9999, 280).start).toBeLessThan(5)
    expect(virtualRange(5, 28, 9999, 280).end).toBe(5)
  })
})

describe('scrollToShow', () => {
  it('看得见就不动,在上方对齐上沿,在下方对齐下沿', () => {
    expect(scrollToShow(5, 20, 0, 200)).toBeNull()
    expect(scrollToShow(2, 20, 100, 200)).toBe(40)
    expect(scrollToShow(20, 20, 0, 200)).toBe(220)
  })
})
