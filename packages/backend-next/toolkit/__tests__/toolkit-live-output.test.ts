import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { SignalBus } from '@onething/backend-next/signal'
import { ToolLiveOutput, TOOL_OUTPUT_BATCH_MS, TOOL_OUTPUT_SIGNAL, type ToolOutputSignal } from '../toolkit-live-output.js'

describe('工具的实时输出', () => {
  it('16ms 内写的并成一批发一个信号,seq 从 1 数;没写东西不发;flush 把攒着的立刻发掉并撤掉定时器', () => {
    const clock = createManualClock()
    const signals = new SignalBus()
    const sent: ToolOutputSignal[] = []
    signals.on<ToolOutputSignal>(TOOL_OUTPUT_SIGNAL, (signal) => { sent.push(signal) })
    const live = new ToolLiveOutput(signals, clock, { sessionId: 's', runId: 'r', toolCallId: 'c' })
    live.write('a')
    live.write('')
    live.write('b')
    clock.advance(TOOL_OUTPUT_BATCH_MS - 1)
    expect(sent).toEqual([])
    clock.advance(1)
    expect(sent).toEqual([{ sessionId: 's', runId: 'r', toolCallId: 'c', seq: 1, text: 'ab' }])
    clock.advance(100)
    expect(sent).toHaveLength(1)
    live.write('c')
    live.flush()
    expect(sent.at(-1)).toEqual({ sessionId: 's', runId: 'r', toolCallId: 'c', seq: 2, text: 'c' })
    expect(clock.pendingTimers()).toBe(0)
    live.flush()
    expect(sent).toHaveLength(2)
  })
})
