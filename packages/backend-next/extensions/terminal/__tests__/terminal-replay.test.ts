import { describe, expect, it } from 'vitest'
import { TerminalReplay } from '../terminal-replay.js'

describe('TerminalReplay', () => {
  it('按序号答 afterSeq 之后的各批与最新序号;没丢过时 dropped 是 null', () => {
    const replay = new TerminalReplay(100)
    expect(replay.after(0)).toEqual({ chunks: [], lastSeq: 0, dropped: null })
    replay.push({ seq: 1, text: 'a' })
    replay.push({ seq: 2, text: 'bb' })
    replay.push({ seq: 3, text: 'ccc' })
    expect(replay.after(0)).toEqual({ chunks: [{ seq: 1, text: 'a' }, { seq: 2, text: 'bb' }, { seq: 3, text: 'ccc' }], lastSeq: 3, dropped: null })
    expect(replay.after(2)).toEqual({ chunks: [{ seq: 3, text: 'ccc' }], lastSeq: 3, dropped: null })
    expect(replay.after(3)).toEqual({ chunks: [], lastSeq: 3, dropped: null })
  })

  it('超过上限整批丢最旧的;要的那一段里有丢掉的,dropped 答丢的是第几批到第几批;最新一批哪怕自己超了也留着', () => {
    const replay = new TerminalReplay(10)
    for (let seq = 1; seq <= 5; seq++) replay.push({ seq, text: 'xxxx' })
    expect(replay.after(0)).toEqual({ chunks: [{ seq: 4, text: 'xxxx' }, { seq: 5, text: 'xxxx' }], lastSeq: 5, dropped: { fromSeq: 1, toSeq: 3 } })
    expect(replay.after(2)).toEqual({ chunks: [{ seq: 4, text: 'xxxx' }, { seq: 5, text: 'xxxx' }], lastSeq: 5, dropped: { fromSeq: 3, toSeq: 3 } })
    expect(replay.after(3).dropped).toBeNull()
    replay.push({ seq: 6, text: 'y'.repeat(25) })
    expect(replay.after(0)).toEqual({ chunks: [{ seq: 6, text: 'y'.repeat(25) }], lastSeq: 6, dropped: { fromSeq: 1, toSeq: 5 } })
  })
})
