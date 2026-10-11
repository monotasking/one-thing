import { describe, expect, it } from 'vitest'
import { SignalBus } from '../signal.js'

describe('SignalBus', () => {
  it('按名字投递;退订后不再收;onAny 收全部', () => {
    const bus = new SignalBus()
    const got: unknown[] = []
    const off = bus.on<number>('a', (n) => got.push(['a', n]))
    bus.onAny((name, payload) => got.push(['any', name, payload]))
    bus.emit('a', 1)
    off()
    bus.emit('a', 2)
    bus.emit('b', 3)
    expect(got).toEqual([['a', 1], ['any', 'a', 1], ['any', 'a', 2], ['any', 'b', 3]])
  })
})
