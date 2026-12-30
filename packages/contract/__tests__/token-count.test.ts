import { describe, expect, it } from 'vitest'
import type { ModelMessage } from '../stages.js'
import { CHARS_PER_TOKEN, countRequestTokens, imageTokensOf, type TextCounter } from '../token-count.js'

const said = (id: string, text: string): ModelMessage => ({ id, role: 'user', content: [{ kind: 'text', text }] })

function spied(factor: number): TextCounter & { readonly seen: string[] } {
  const seen: string[] = []
  return { seen, count: (text) => { seen.push(text); return text.length * factor } }
}

const tokens = (messages: readonly ModelMessage[], counter: TextCounter): number => countRequestTokens({ system: '', systemParts: [], messages, tools: [], counter })

describe('数一次请求的 token', () => {
  it('数过的消息不再数,只数新加的;结果与从头数一样', () => {
    const counter = spied(1)
    const history = [said('a', 'one'), said('b', 'three')]
    expect(tokens(history, counter)).toBe(8)
    expect(tokens([...history, said('c', 'x')], counter)).toBe(9)
    expect(counter.seen).toEqual(['one', 'three', 'x'])
  })

  it('换了计数法就重新数,两种的结果互不串', () => {
    const history = [said('a', 'four')]
    expect(tokens(history, spied(1))).toBe(4)
    expect(tokens(history, spied(3))).toBe(12)
    expect(tokens(history, CHARS_PER_TOKEN)).toBe(1)
  })

  it('同一个 id 换了内容是新消息,照新内容数', () => {
    const counter = spied(1)
    expect(tokens([said('a', 'long text')], counter)).toBe(9)
    expect(tokens([said('a', 'hi')], counter)).toBe(2)
  })
})

describe('按尺寸折算图片', () => {
  it('JPEG 的尺寸排在很长的附加信息后面时照样读得到', () => {
    const segment = (marker: number, body: Buffer): Buffer => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body])
    const frame = segment(0xc0, Buffer.from([8, 0, 140, 1, 24, 3]))
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, Buffer.alloc(30_000)), frame, Buffer.alloc(40)])
    expect(imageTokensOf(jpeg.toString('base64'))).toBe(50)
  })
})
