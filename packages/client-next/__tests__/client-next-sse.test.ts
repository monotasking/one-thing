import { describe, expect, it } from 'vitest'
import { sseEvents } from '../client-next-sse.js'

describe('sseEvents', () => {
  it('按空行切帧,跨块拼接,认 event / data / id', () => {
    const buffer = { text: '' }
    const first = [...sseEvents(buffer, 'event: record\nid: 7\ndata: {"a":1}\n\nevent: signal\ndata: {"b"')]
    expect(first).toEqual([{ event: 'record', id: '7', data: '{"a":1}' }])
    const second = [...sseEvents(buffer, ':2}\n\n')]
    expect(second).toEqual([{ event: 'signal', id: null, data: '{"b":2}' }])
  })
})
