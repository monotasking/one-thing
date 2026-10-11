import { describe, expect, it } from 'vitest'
import { createManualClock } from '../clock.js'

describe('createManualClock', () => {
  it('到点才跑,按到点顺序跑,取消了就不跑', () => {
    const clock = createManualClock(100)
    const fired: string[] = []
    clock.setTimeout(() => fired.push('b'), 20)
    const cancel = clock.setTimeout(() => fired.push('x'), 5)
    clock.setTimeout(() => fired.push('a'), 10)
    cancel()
    clock.advance(9)
    expect(fired).toEqual([])
    clock.advance(11)
    expect(fired).toEqual(['a', 'b'])
    expect(clock.now()).toBe(120)
    expect(clock.pendingTimers()).toBe(0)
  })
})
