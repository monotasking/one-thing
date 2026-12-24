import { describe, expect, it } from 'vitest'
import { indentEdit, indentOf, newLineEdit, outdentEdit } from '../code-indent'
import type { TextEdit } from '../code-indent'

function run(text: string, edit: TextEdit | null): string {
  if (!edit) return text
  const next = text.slice(0, edit.from) + edit.insert + text.slice(edit.to)
  const [start, end] = edit.selection
  return `${next.slice(0, start)}[${next.slice(start, end)}]${next.slice(end)}`
}

describe('缩进', () => {
  it('跟着文件自己的缩进走', () => {
    expect(indentOf('a {\n    b\n}')).toBe('    ')
    expect(indentOf('a {\n\tb\n}')).toBe('\t')
    expect(indentOf('a')).toBe('  ')
  })

  it('没有跨行就在光标处插一格,跨了行就整段右移', () => {
    expect(run('ab', indentEdit('ab', 1, 1, '  '))).toBe('a  []b')
    expect(run('one\n\ntwo', indentEdit('one\n\ntwo', 1, 8, '  '))).toBe('  o[ne\n\n  two]')
  })

  it('往回缩:空格不够一格就有多少去多少,没得去就不动', () => {
    expect(run('    one\n two', outdentEdit('    one\n two', 5, 12, '  '))).toBe('  o[ne\ntwo]')
    expect(outdentEdit('one', 0, 0, '  ')).toBeNull()
  })

  it('回车带上这一行的缩进', () => {
    expect(run('  one', newLineEdit('  one', 5, 5))).toBe('  one\n  []')
    expect(run('  one', newLineEdit('  one', 0, 0))).toBe('\n[]  one')
  })
})
