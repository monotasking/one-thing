import { describe, expect, it } from 'vitest'
import { holdOpenMarker } from '../../text/open-marker'
import { MarkdownStream } from '../incremental'
import { parseMarkdown } from '../parse'

const TEXT = [
  '## 标题',
  '',
  '第一段有 **粗体** 和 `code`。',
  '',
  '1. **请求层**:抛出错误',
  '2. **登录页**:接住它',
  '',
  '```ts',
  'const a = `x ** y`',
  '```',
  '',
  '最后一段 **收尾**。',
].join('\n')

describe('尾巴变了、前半段没变', () => {
  it('逐字喂临时收尾过的文本,每一步都与从头解析相同', () => {
    let now = 0
    const stream = new MarkdownStream(() => now)
    for (let length = 1; length <= TEXT.length; length += 1) {
      now += 32
      const text = holdOpenMarker(TEXT.slice(0, length))
      const { parsed } = stream.parseBlocks('m', text, false)
      expect(parsed, text).toEqual(parseMarkdown(text))
    }
  })
})
