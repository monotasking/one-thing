import { describe, expect, it } from 'vitest'
import type { StateStack } from 'shiki/textmate'
import { highlight, loadHighlighter } from '../highlight'
import { LinePainter, loadLineGrammar } from '../line-painter'
import type { LineGrammar } from '../line-painter'

const SOURCE = ['/* 开头', '还在注释里 */', 'export const total = (rows: Row[]) => rows.length + 12', "const name = 'x' // 尾巴", '', 'function read<T>(value: T): T {', '  return value', '}']

const stateOf = (open: boolean): StateStack => ({ open, equals: (other: { open: boolean }) => other.open === open }) as unknown as StateStack

function countingGrammar(): { grammar: LineGrammar; painted: string[] } {
  const painted: string[] = []
  return {
    painted,
    grammar: {
      initial: stateOf(false),
      paint(text, before) {
        painted.push(text)
        const wasOpen = (before as unknown as { open: boolean }).open
        const open = text.includes('/*') ? true : text.includes('*/') ? false : wasOpen
        return { tokens: [{ content: text, offset: 0, color: wasOpen ? 'comment' : 'code' }], after: stateOf(open) }
      },
    },
  }
}

describe('逐行上色', () => {
  it('和整篇一次上色的颜色逐字一致', async () => {
    await loadHighlighter()
    for (const mode of ['light', 'dark'] as const) {
      const painter = new LinePainter((await loadLineGrammar('typescript', mode))!)
      painter.update(SOURCE)
      expect(painter.paintFor(10_000)).toBe(true)
      const whole = highlight(SOURCE.join('\n'), 'typescript', mode)!
      const perCharacter = (tokens: readonly { content: string; color?: string }[] = []) => tokens.flatMap((token) => [...token.content].map(() => token.color))
      SOURCE.forEach((_, index) => expect(perCharacter(painter.tokensAt(index)), `${mode} ${index}`).toEqual(perCharacter(whole[index])))
    }
  })

  it('改一行只重算那一行;开了注释才往下重算,到状态一样的地方停', () => {
    const { grammar, painted } = countingGrammar()
    const painter = new LinePainter(grammar)
    const lines = ['a', 'b', 'c', '*/', 'e', 'f']
    painter.update(lines)
    painter.paintFor(1000)
    painted.length = 0
    painter.update(['a', 'b2', 'c', '*/', 'e', 'f'])
    painter.paintFor(1000)
    expect(painted).toEqual(['b2'])
    painted.length = 0
    painter.update(['a', '/*', 'c', '*/', 'e', 'f'])
    painter.paintFor(1000)
    expect(painted).toEqual(['/*', 'c', '*/'])
    expect(painter.tokensAt(2)?.[0].color).toBe('comment')
    expect(painter.tokensAt(4)?.[0].color).toBe('code')
  })

  it('时间用完先停,下次接着算;还没算到的行先留着原来的颜色', () => {
    const { grammar, painted } = countingGrammar()
    const painter = new LinePainter(grammar)
    painter.update(['a', 'b', 'c'])
    expect(painter.paintFor(-1)).toBe(false)
    expect(painted).toEqual(['a'])
    expect(painter.tokensAt(2)).toBeUndefined()
    expect(painter.paintFor(1000)).toBe(true)
    painter.update(['x', 'a', 'b', 'c'])
    expect(painter.tokensAt(3)?.[0].content).toBe('c')
  })
})
