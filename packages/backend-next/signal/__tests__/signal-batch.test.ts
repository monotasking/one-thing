import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { SIGNAL_BATCH_MS, SignalBatch, SignalBus } from '../signal.js'

describe('SignalBatch', () => {
  it('16ms 内写的并成一批发一个信号(来源各格 + seq + text),seq 从 1 数;没写东西不发;flush 把攒着的立刻发掉并撤掉定时器', () => {
    const clock = createManualClock()
    const signals = new SignalBus()
    const sent: unknown[] = []
    signals.on('x.output', (signal) => { sent.push(signal) })
    const batch = new SignalBatch(signals, clock, 'x.output', { sessionId: 's', number: 1 })
    batch.write('a')
    batch.write('')
    batch.write('b')
    clock.advance(SIGNAL_BATCH_MS - 1)
    expect(sent).toEqual([])
    clock.advance(1)
    expect(sent).toEqual([{ sessionId: 's', number: 1, seq: 1, text: 'ab' }])
    clock.advance(100)
    expect(sent).toHaveLength(1)
    batch.write('c')
    batch.flush()
    expect(sent.at(-1)).toEqual({ sessionId: 's', number: 1, seq: 2, text: 'c' })
    expect(clock.pendingTimers()).toBe(0)
    batch.flush()
    expect(sent).toHaveLength(2)
  })
})
