import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CodeEditor } from '../CodeEditor'
import { lineIndexAt, lineStartsOf, widestColumns } from '../code-text'
import { lineMarksOf } from '../line-marks'

function Host({ first, base = null, jumpLine = 0, onText, onShowChange }: { first: string; base?: string | null; jumpLine?: number; onText?: (text: string) => void; onShowChange?: (line: number) => void }) {
  const [text, setText] = useState(first)
  return (
    <div data-code-scroller="" data-testid="scroller">
      <CodeEditor
        text={text}
        lang={null}
        wrap={false}
        label="a.ts"
        readOnly={false}
        jumpLine={jumpLine}
        takeFocus={false}
        base={base}
        onText={(next) => {
          setText(next)
          onText?.(next)
        }}
        onCaretLine={() => undefined}
        onShowChange={onShowChange}
      />
    </div>
  )
}

const area = () => screen.getByTestId<HTMLTextAreaElement>('viewer-editor')
const row = (line: number) => document.querySelector<HTMLElement>(`[data-line="${line}"]`)

describe('代码编辑器', () => {
  it('打字的地方和画出来的代码是同一份文字', () => {
    render(<Host first={'a\nb'} />)
    fireEvent.change(area(), { target: { value: 'a\nbb\nc' } })
    expect([1, 2, 3].map((line) => row(line)?.textContent)).toEqual(['a', 'bb', 'c'])
  })

  it('光标在哪一行,哪一行亮着', () => {
    render(<Host first={'a\nb\nc'} />)
    area().setSelectionRange(2, 2)
    fireEvent.select(area())
    expect(row(2)?.dataset.current).toBe('true')
    expect(row(1)?.dataset.current).toBeUndefined()
  })

  it('原来是 CRLF 换行的文件,打完字还是 CRLF', () => {
    const onText = vi.fn()
    render(<Host first={'a\r\nb'} onText={onText} />)
    expect(row(1)?.textContent).toBe('a')
    fireEvent.change(area(), { target: { value: 'a\nbc' } })
    expect(onText).toHaveBeenCalledWith('a\r\nbc')
  })

  it('Tab 插一格缩进;按过 Esc 之后 Tab 交还给页面', () => {
    render(<Host first="ab" />)
    area().setSelectionRange(0, 0)
    expect(fireEvent.keyDown(area(), { key: 'Tab' })).toBe(false)
    expect(area().value).toBe('  ab')
    fireEvent.keyDown(area(), { key: 'Escape' })
    expect(fireEvent.keyDown(area(), { key: 'Tab' })).toBe(true)
  })

  it('正在选输入法候选字时,回车不当成换行', () => {
    render(<Host first="ab" />)
    expect(fireEvent.keyDown(area(), { key: 'Enter', isComposing: true })).toBe(true)
    expect(area().value).toBe('ab')
  })

  it('和提交里不一样的行带着标记,点行号那一栏去看这处改动', () => {
    const onShowChange = vi.fn()
    render(<Host first={'a\nB\nc\nnew'} base={'a\nb\nc'} onShowChange={onShowChange} />)
    expect([1, 2, 3, 4].map((line) => row(line)?.dataset.change)).toEqual([undefined, 'mod', undefined, 'add'])
    fireEvent.click(row(1) as HTMLElement)
    expect(onShowChange).not.toHaveBeenCalled()
    fireEvent.click(row(2) as HTMLElement)
    expect(onShowChange).toHaveBeenCalledWith(2)
  })

  it('两万行只画看得见的那一段;跳到很后面的一行,那一行画出来', () => {
    const many = Array.from({ length: 20_000 }, (_, index) => `line ${index + 1}`).join('\n')
    const { rerender } = render(<Host first={many} />)
    const scroller = screen.getByTestId('scroller')
    Object.defineProperties(scroller, { clientHeight: { value: 600 }, scrollTop: { value: 0, writable: true } })
    expect(document.querySelectorAll('[data-line]').length).toBeLessThan(120)
    rerender(<Host first={many} jumpLine={15_000} />)
    fireEvent.scroll(scroller)
    expect(row(15_000)?.textContent).toBe('line 15000')
    expect(document.querySelectorAll('[data-line]').length).toBeLessThan(120)
  })
})

describe('行的算法', () => {
  it('光标偏移落在哪一行', () => {
    const starts = lineStartsOf(['ab', '', 'c'])
    expect([0, 2, 3, 4, 5].map((offset) => lineIndexAt(starts, offset))).toEqual([0, 0, 1, 2, 2])
  })

  it('最宽一行按两格算汉字', () => {
    expect(widestColumns(['abcdef', '汉字汉字', '\tx'])).toBe(8)
  })

  it('删掉的内容标在接上来的那一行,删在文末就标在最后一行', () => {
    expect([...lineMarksOf(['a', 'b', 'c'], ['a', 'c'])]).toEqual([[1, 'del']])
    expect([...lineMarksOf(['a', 'b'], ['a'])]).toEqual([[0, 'del']])
  })
})
