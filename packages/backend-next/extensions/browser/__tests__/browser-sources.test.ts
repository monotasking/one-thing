import { describe, expect, it } from 'vitest'
import type { FoldedMessage } from '@onething/contract/session-fold'
import { seenTextOf, urlSeenIn } from '../browser-sources.js'

const user = (content: string): FoldedMessage => ({
  role: 'user', id: 'u1', seq: 1, time: 1, branchId: 'b', content, attachments: [], source: 'user', origin: { kind: 'app' }, deleted: false,
} as unknown as FoldedMessage)

const assistant = (parts: unknown[]): FoldedMessage => ({ role: 'assistant', id: 'a1', parts, deleted: false } as unknown as FoldedMessage)

describe('网址来源', () => {
  it('用户消息和工具结果里的网址算见过,模型自己写的参数不算', () => {
    const seen = seenTextOf([
      user('帮我看看 https://example.com/post/1'),
      assistant([
        { kind: 'tool', toolId: 'web_search', args: { query: 'https://made-up.test/?leak=1' }, result: { text: '[1] 标题\nhttps://news.example.org/a?id=2' } },
        { kind: 'text', content: '我去 https://model-only.test/x 看看' },
      ]),
    ])
    expect(urlSeenIn(seen, 'https://example.com/post/1')).toBe(true)
    expect(urlSeenIn(seen, 'https://news.example.org/a?id=2')).toBe(true)
    expect(urlSeenIn(seen, 'https://made-up.test/?leak=1')).toBe(false)
    expect(urlSeenIn(seen, 'https://model-only.test/x')).toBe(false)
  })

  it('井号后面不算,末尾斜杠不算;只有站点根地址才凭域名放行', () => {
    const seen = seenTextOf([user('看 https://example.com/post/1 和 weibo.com')])
    expect(urlSeenIn(seen, 'https://example.com/post/1#comments')).toBe(true)
    expect(urlSeenIn(seen, 'https://example.com/post/1/')).toBe(true)
    expect(urlSeenIn(seen, 'https://weibo.com/')).toBe(true)
    expect(urlSeenIn(seen, 'https://weibo.com/search?q=secret')).toBe(false)
  })

  it('删掉的消息不算', () => {
    const seen = seenTextOf([{ ...user('https://gone.example.com/a'), deleted: true } as FoldedMessage])
    expect(urlSeenIn(seen, 'https://gone.example.com/a')).toBe(false)
  })
})
