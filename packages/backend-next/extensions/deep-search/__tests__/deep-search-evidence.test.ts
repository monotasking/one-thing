import { describe, expect, it } from 'vitest'
import type { FoldedMessage } from '@onething/contract/session-fold'
import { collectEvidence } from '../deep-search-evidence.js'

function assistant(parts: FoldedMessage extends infer _ ? unknown : never): FoldedMessage {
  return { role: 'assistant', parts } as unknown as FoldedMessage
}

describe('deep-search evidence', () => {
  it('收集 done 的联网工具结果，去重来源', () => {
    const messages = [
      assistant([
        { kind: 'tool', requestIndex: 0, id: 'c1', toolId: 'web_search', args: { query: 'electron memory' }, startedAt: 1, status: 'done', result: { text: '[1] Electron\nhttps://electronjs.org/docs\nmemory' } },
        { kind: 'tool', requestIndex: 0, id: 'c2', toolId: 'web_fetch', args: { url: 'https://electronjs.org/docs' }, startedAt: 2, status: 'done', result: { text: '# Docs\nhttps://electronjs.org/docs\nbody' } },
        { kind: 'tool', requestIndex: 0, id: 'c3', toolId: 'web_search', args: { query: 'pending' }, startedAt: 3, status: 'pending' },
      ]),
    ]
    const evidence = collectEvidence(messages)
    expect(evidence.calls).toHaveLength(2)
    expect(evidence.sources).toEqual(['https://electronjs.org/docs'])
    expect(evidence.text).toContain('深搜证据（2 次工具调用）')
    expect(evidence.text).toContain('web_search「electron memory」')
    expect(evidence.text).toContain('来源：')
  })

  it('没有工具结果时明确说没有证据', () => {
    expect(collectEvidence([]).text).toContain('没有取到证据')
  })
})
