import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import { CodeLines } from './CodeLines'
import type { CodeLine } from './CodeLines'
import { indentEdit, indentOf, newLineEdit, outdentEdit } from './code-indent'
import type { TextEdit } from './code-indent'
import { digitsOf, lineIndexAt, lineStartsOf, linesOf, widestColumns, withBreaksOf, withPlainBreaks } from './code-text'
import { lineMarksOf } from './line-marks'
import { useLineColors } from './useLineColors'
import { codeScrollerOf, lineHeightOf, useRowWindow } from './useRowWindow'
import s from './CodeEditor.module.css'

const SKIP_LINES = 2000
const JUMP_FROM_TOP = 0.35

export interface CodeEditorProps {
  text: string
  lang: string | null
  wrap: boolean
  label: string
  readOnly: boolean
  jumpLine: number
  takeFocus: boolean
  base: string | null
  onText: (text: string) => void
  onCaretLine: (line: number) => void
  onShowChange?: (line: number) => void
}

function apply(area: HTMLTextAreaElement, edit: TextEdit): boolean {
  area.setSelectionRange(edit.from, edit.to)
  const typed = typeof document.execCommand === 'function' && document.execCommand('insertText', false, edit.insert)
  if (!typed) area.setRangeText(edit.insert, edit.from, edit.to, 'end')
  area.setSelectionRange(...edit.selection)
  return typed
}

export function CodeEditor({ text, lang, wrap, label, readOnly, jumpLine, takeFocus, base, onText, onCaretLine, onShowChange }: CodeEditorProps) {
  const shown = useMemo(() => withPlainBreaks(text), [text])
  const lines = useMemo(() => linesOf(shown), [shown])
  const starts = useMemo(() => lineStartsOf(lines), [lines])
  const columns = useMemo(() => widestColumns(lines), [lines])
  const colors = useLineColors(lines, lang)

  const settledLines = useDeferredValue(lines)
  const baseLines = useMemo(() => (base === null ? null : linesOf(withPlainBreaks(base))), [base])
  const marks = useMemo(() => (baseLines ? lineMarksOf(baseLines, settledLines) : null), [baseLines, settledLines])

  const rowsRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const leavesOnTab = useRef(false)
  const [caret, setCaret] = useState<number | null>(null)
  const range = useRowWindow(lines.length, rowsRef, wrap)

  const rows: CodeLine[] = []
  for (let index = range.start; index < range.end; index += 1) rows.push({ text: lines[index], newNo: index + 1, tokens: colors(index) })

  const followCaret = (area: HTMLTextAreaElement) => {
    const line = lineIndexAt(starts, area.selectionEnd) + 1
    if (line === caret) return
    setCaret(line)
    onCaretLine(line)
  }

  useEffect(() => {
    /* ui-consume-allow: focus-outside-focus — 光标落进自己这块作用域里的输入框,不跨作用域 */
    if (takeFocus) areaRef.current?.focus({ preventScroll: true })
  }, [takeFocus])

  const linesNow = useRef({ starts })
  useLayoutEffect(() => {
    linesNow.current = { starts }
  })

  useEffect(() => {
    const view = codeScrollerOf(rowsRef.current)
    const area = areaRef.current
    if (!jumpLine || !area) return
    const line = Math.min(jumpLine, linesNow.current.starts.length)
    area.setSelectionRange(linesNow.current.starts[line - 1], linesNow.current.starts[line - 1])
    setCaret(line)
    if (!view) return
    const row = rowsRef.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)
    const top = wrap && row ? row.offsetTop : (line - 1) * lineHeightOf(rowsRef.current)
    view.scrollTop = Math.max(0, top - view.clientHeight * JUMP_FROM_TOP)
  }, [jumpLine, wrap])

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const leaving = leavesOnTab.current
    leavesOnTab.current = event.key === 'Escape'
    if (readOnly || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
    const area = event.currentTarget
    const { selectionStart, selectionEnd, value } = area
    const edit = (() => {
      if (event.key === 'Enter' && !event.shiftKey) return newLineEdit(value, selectionStart, selectionEnd)
      if (event.key !== 'Tab' || leaving) return undefined
      return event.shiftKey ? outdentEdit(value, selectionStart, selectionEnd, indentOf(value)) : indentEdit(value, selectionStart, selectionEnd, indentOf(value))
    })()
    if (edit === undefined) return
    event.preventDefault()
    if (edit && !apply(area, edit)) onText(withBreaksOf(text, area.value))
  }

  const onGutter = (event: MouseEvent<HTMLDivElement>) => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-line]') : null
    if (row?.dataset.change && onShowChange) onShowChange(Number(row.dataset.line))
  }

  return (
    /* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */
    <div
      className={wrap ? `${s.editor} ${s.wrap}` : s.editor}
      data-code-editor=""
      data-shows-change={onShowChange ? 'true' : undefined}
      style={{ '--code-digits': digitsOf(lines.length), '--code-columns': columns } as CSSProperties}
      onClick={onGutter}
    >
      <div ref={rowsRef} className={s.rows} style={wrap ? undefined : ({ '--code-before': range.start, '--code-count': lines.length } as CSSProperties)}>
        <CodeLines
          lines={rows}
          numbers="single"
          wrap={wrap}
          skip={wrap && lines.length > SKIP_LINES}
          testId="viewer-code"
          rootAttrs={{ 'data-viewer-lines': String(lines.length) }}
          rowAttrs={(line) => ({
            'data-line': String(line.newNo),
            'data-current': line.newNo === caret ? 'true' : undefined,
            'data-change': marks?.get((line.newNo ?? 0) - 1),
          })}
        />
      </div>
      <textarea
        ref={areaRef}
        className={s.typing}
        data-focus-ring="none"
        data-testid="viewer-editor"
        value={shown}
        readOnly={readOnly}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        aria-label={label}
        onKeyDown={onKeyDown}
        onSelect={(event) => followCaret(event.currentTarget)}
        onChange={(event) => onText(withBreaksOf(text, event.currentTarget.value))}
      />
    </div>
  )
}
