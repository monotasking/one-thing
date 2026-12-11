import { locate } from '@shared/text/line-edit'
import { focusElement } from '../../focus/target'
import { DocHistory, type EditKind, type HistoryEntry } from './doc-history'
import type { EditorDocument } from './editor-document'
import { analyzeUnit, type Analysis } from './inline-tokens'
import { paint, type PaintClasses } from './paint'
import { splitValueAt } from './split'
import { canonicalPosition, insideGroups, REVEAL_POLICIES, sourceToView, viewToSource, type RevealMode } from './reveal'
import {
  continuedPrefix,
  editValueOf,
  isList,
  isMultiline,
  linesFromEdit,
  parseUnits,
  prefixOf,
  renumberOrdered,
  startsBlock,
  type ListUnit,
  type Unit,
} from './units'


export interface EditorDom {
  unitContent(start: number): HTMLElement | null
  scroller(): HTMLElement | null
  commit(): void
}

export interface CaretControllerOptions {
  readonly mode: () => RevealMode
  readonly classes: PaintClasses
  readonly onActiveChange?: (start: number | null) => void
  readonly hidden?: () => ReadonlySet<number>
}

interface ActiveState {
  start: number
  unit: Unit
  span: number
  value: string
  anchor: number
  focus: number
  analysis: Analysis
  vis: readonly number[]
  revealed: ReadonlySet<number>
  current: number | null
  goalX?: number
  goalFor?: number
  sticky?: number
  freshPair?: number
  composing: boolean
  compositionRange?: [number, number]
  pointer: boolean
  dragFrom: number
  pad?: { above: boolean; below: boolean }
  stale?: boolean
}

type Bias = 'low' | 'high'

const RESTING_CACHE_LIMIT = 2000

const EMPTY_SET: ReadonlySet<number> = new Set()

const MARK_OF = { strong: '**', emphasis: '*', code: '`' } as const
type MarkKind = keyof typeof MARK_OF

let segmenter: Intl.Segmenter | null | undefined

function graphemeAt(text: string, index: number): [number, number] {
  if (segmenter === undefined) segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  if (!segmenter) return [index, index + 1]
  for (const part of segmenter.segment(text)) {
    if (part.index <= index && index < part.index + part.segment.length) return [part.index, part.index + part.segment.length]
  }
  return [index, index + 1]
}

function viewOffsetOf(root: Node, node: Node, offset: number): number {
  const range = document.createRange()
  range.setStart(root, 0)
  try { range.setEnd(node, offset) } catch { return 0 }
  return range.toString().length
}

function domPoint(root: HTMLElement, viewOffset: number): { node: Node; offset: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let acc = 0
  let last: Text | null = null
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    last = n
    if (acc + n.length >= viewOffset) return { node: n, offset: viewOffset - acc }
    acc += n.length
  }
  return last ? { node: last, offset: last.length } : { node: root, offset: 0 }
}

function rectAt(root: HTMLElement, viewOffset: number): DOMRect {
  const point = domPoint(root, viewOffset)
  const range = document.createRange()
  range.setStart(point.node, point.offset)
  range.collapse(true)
  let rect = range.getClientRects()[0]
  if (!rect) {
    const marker = document.createElement('span')
    marker.textContent = '​'
    range.insertNode(marker)
    rect = marker.getBoundingClientRect()
    marker.remove()
    root.normalize()
  }
  return rect
}

function lineHeightOf(element: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(element).lineHeight) || 22
}

function offsetAtPoint(element: HTMLElement, x: number, y: number): number {
  const box = element.getBoundingClientRect()
  const cx = Math.min(Math.max(x, box.left + 1), box.right - 1)
  const cy = Math.min(Math.max(y, box.top + 2), box.bottom - 2)
  let node: Node | null = null
  let offset = 0
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  if (doc.caretPositionFromPoint) {
    const position = doc.caretPositionFromPoint(cx, cy)
    if (position) { node = position.offsetNode; offset = position.offset }
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(cx, cy)
    if (range) { node = range.startContainer; offset = range.startOffset }
  }
  if (!node || !element.contains(node)) return cx > box.left + box.width / 2 ? Number.POSITIVE_INFINITY : 0
  return viewOffsetOf(element, node, offset)
}

function blankItemLike(unit: ListUnit): string {
  return unit.type === 'ordered' ? prefixOf(unit) : continuedPrefix(unit)
}

export class CaretController {
  private active: ActiveState | null = null
  private readonly history = new DocHistory()
  private applying = false
  private readonly restingCache = new Map<string, string>()

  constructor(
    private readonly doc: EditorDocument,
    private readonly dom: EditorDom,
    private readonly options: CaretControllerOptions,
  ) {}

  attach(): () => void {
    return this.doc.subscribe(change => { if (change.kind === 'server') this.rebaseAfterServerChange(change.previous) })
  }

  get activeStart(): number | null {
    return this.active?.start ?? null
  }

  get draftLine(): number | undefined {
    const a = this.active
    return a && a.unit.type === 'para' && (this.doc.lines[a.start] ?? 'x').trim() === '' ? a.start : undefined
  }

  private units(): Unit[] {
    return parseUnits(this.doc.lines, this.draftLine)
  }

  snapshot(): { start: number; anchor: number; focus: number; value: string; viewFocus: number; visible: readonly number[] } | null {
    const a = this.active
    return a ? { start: a.start, anchor: a.anchor, focus: a.focus, value: a.value, viewFocus: sourceToView(a.vis, a.focus), visible: a.vis } : null
  }



  restingHtml(unit: Unit, lines: readonly string[]): string {
    const value = editValueOf(unit, lines)
    const key = `${unit.type}\u0000${value}`
    const cached = this.restingCache.get(key)
    if (cached !== undefined) return cached
    const html = paint(analyzeUnit(unit, value), new Set(), null, this.options.classes).html
    if (this.restingCache.size > RESTING_CACHE_LIMIT) this.restingCache.clear()
    this.restingCache.set(key, html)
    return html
  }


  open(start: number, anchor: number | 'end', focus?: number | 'end'): void {
    const leaving = this.active
    if (leaving && leaving.start !== start) start = this.dropDraft(leaving, start)
    const unit = parseUnits(this.doc.lines, start).find(u => u.start === start)
    if (!unit) { this.close(); return }
    const value = editValueOf(unit, this.doc.lines)
    const clamp = (x: number | 'end') => Math.max(0, Math.min(value.length, x === 'end' ? value.length : x))
    const analysis = analyzeUnit(unit, value)
    const resting = paint(analysis, new Set(), null, this.options.classes)
    const state: ActiveState = {
      start, unit, span: unit.end - unit.start + 1, value, analysis, vis: resting.vis, revealed: new Set(), current: null,
      anchor: clamp(anchor), focus: clamp(focus ?? anchor), composing: false, pointer: false, dragFrom: 0,
    }
    if (this.options.mode() === 'none') {
      state.focus = canonicalPosition(analysis, resting.vis, value.length, sourceToView(resting.vis, state.focus))
      state.anchor = focus === undefined || focus === anchor
        ? state.focus
        : canonicalPosition(analysis, resting.vis, value.length, sourceToView(resting.vis, state.anchor))
    }
    const changed = this.active?.start !== start
    this.active = state
    if (changed) this.options.onActiveChange?.(start)
    this.dom.commit()
    this.refresh(true)
  }

  close(): void {
    if (!this.active) return
    this.dropDraft(this.active)
    this.active = null
    this.options.onActiveChange?.(null)
    this.dom.commit()
    void this.doc.flush()
  }

  repaint(): void {
    if (this.active) this.refresh(true)
  }


  private editor(): HTMLElement | null {
    return this.active ? this.dom.unitContent(this.active.start) : null
  }

  private resolve(a: ActiveState, viewOffset: number, bias: Bias): number {
    const length = a.value.length
    if (viewOffset === Number.POSITIVE_INFINITY) return length
    return this.options.mode() === 'none'
      ? canonicalPosition(a.analysis, a.vis, length, viewOffset)
      : viewToSource(a.vis, length, viewOffset, bias)
  }

  private refresh(force: boolean): void {
    const a = this.active
    const ed = this.editor()
    if (!a || !ed) return
    const analysis = analyzeUnit(a.unit, a.value)
    const lo = Math.min(a.anchor, a.focus)
    const hi = Math.max(a.anchor, a.focus)
    const mode = this.options.mode()
    const revealed = REVEAL_POLICIES[mode].revealed(analysis, lo, hi)
    const current = mode === 'none' ? (insideGroups(analysis, a.focus)[0]?.id ?? null) : null
    a.analysis = analysis
    const same = revealed.size === a.revealed.size && [...revealed].every(id => a.revealed.has(id))
    if (force || !same || current !== a.current) {
      a.revealed = revealed
      a.current = current
      const painted = paint(analysis, revealed, current, this.options.classes)
      a.vis = painted.vis
      ed.innerHTML = painted.html + (a.value.endsWith('\n') ? '<br>' : '')
    }
    this.applySelection()
    this.scrollCaretIntoView()
  }

  private applySelection(): void {
    const a = this.active
    const ed = this.editor()
    if (!a || !ed) return
    this.applying = true
    try {
      focusElement(ed)
      const pa = domPoint(ed, sourceToView(a.vis, a.anchor))
      const pf = domPoint(ed, sourceToView(a.vis, a.focus))
      getSelection()?.setBaseAndExtent(pa.node, pa.offset, pf.node, pf.offset)
    } finally {
      this.applying = false
    }
  }

  private scrollCaretIntoView(): void {
    const a = this.active
    const ed = this.editor()
    const scroller = this.dom.scroller()
    if (!a || !ed || !scroller) return
    const rect = rectAt(ed, sourceToView(a.vis, a.focus))
    const box = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
    const pad = 8
    if (rect.bottom > box.bottom - pad) scroller.scrollTop += rect.bottom - box.bottom + pad
    else if (rect.top < box.top + pad) scroller.scrollTop -= box.top + pad - rect.top
  }


  private caretMemo(): HistoryEntry['caret'] {
    const a = this.active
    return a ? { start: a.start, anchor: a.anchor, focus: a.focus } : null
  }

  private record(kind: EditKind): void {
    this.history.record(kind, { lines: this.doc.lines.slice(), caret: this.caretMemo() })
  }

  private writeThrough(): void {
    const a = this.active
    if (!a) return
    const next = linesFromEdit(a.unit, a.value)
    const lines = this.doc.lines.slice()
    lines.splice(a.start, a.span, ...next)
    const spanChanged = next.length !== a.span
    a.span = next.length
    this.doc.setLines(lines)
    const reparsed = parseUnits(this.doc.lines, a.start).find(u => u.start === a.start)
    if (!reparsed || reparsed.type !== a.unit.type) {
      const keep = { anchor: a.anchor, focus: a.focus }
      this.dom.commit()
      this.open(a.start, keep.anchor, keep.focus)
      return
    }
    if (spanChanged) this.dom.commit()
  }

  private replaceRange(from: number, to: number, text: string, kind: EditKind = 'type'): void {
    const a = this.active
    if (!a) return
    this.record(kind)
    if (!isMultiline(a.unit)) text = text.replace(/\n/g, ' ')
    a.value = a.value.slice(0, from) + text + a.value.slice(to)
    a.anchor = a.focus = from + text.length
    if (this.options.mode() === 'none') {
      if (text) a.freshPair = undefined
      this.dropEmptyElements(a)
    }
    a.sticky = undefined
    a.goalX = undefined
    this.writeThrough()
    if (this.active === a) this.refresh(true)
  }

  private dropEmptyElements(a: ActiveState): void {
    const pattern = /\*\*\*\*|~~~~|``/g
    let out = ''
    let last = 0
    let caret = a.focus
    for (let m = pattern.exec(a.value); m; m = pattern.exec(a.value)) {
      const middle = m.index + m[0].length / 2
      if (a.freshPair !== undefined && middle === a.freshPair && middle === a.focus) continue
      out += a.value.slice(last, m.index)
      last = m.index + m[0].length
      if (m.index < a.focus) caret -= Math.min(m[0].length, a.focus - m.index)
    }
    a.value = out + a.value.slice(last)
    a.anchor = a.focus = caret
  }

  private visibleCluster(a: ActiveState, direction: -1 | 1): [number, number] | null {
    let index: number | undefined
    if (direction < 0) {
      for (let i = a.vis.length - 1; i >= 0; i--) if (a.vis[i] < a.focus) { index = a.vis[i]; break }
    } else {
      index = a.vis.find(x => x >= a.focus)
    }
    return index === undefined ? null : graphemeAt(a.value, index)
  }

  private withLines(mutate: (lines: string[]) => void): void {
    this.record('struct')
    if (this.active) this.active.stale = true
    const lines = this.doc.lines.slice()
    mutate(lines)
    this.doc.setLines(lines)
  }

  private hiddenSet(): ReadonlySet<number> {
    return this.options.hidden?.() ?? EMPTY_SET
  }

  private visibleUnits(): Unit[] {
    const hidden = this.hiddenSet()
    const units = this.units()
    return hidden.size ? units.filter(u => !hidden.has(u.start)) : units
  }

  private neighbour(delta: -1 | 1): Unit | undefined {
    const a = this.active
    if (!a) return undefined
    const hidden = this.hiddenSet()
    const units = this.units()
    const index = units.findIndex(u => u.start === a.start)
    for (let i = index + delta; i >= 0 && i < units.length; i += delta) if (!hidden.has(units[i].start)) return units[i]
    return undefined
  }

  private adjacent(delta: -1 | 1): { unit: Unit; hidden: boolean } | undefined {
    const a = this.active
    if (!a) return undefined
    const units = this.units()
    const unit = units[units.findIndex(u => u.start === a.start) + delta]
    return unit ? { unit, hidden: this.hiddenSet().has(unit.start) } : undefined
  }

  ensureVisible(): void {
    const a = this.active
    if (!a || !this.hiddenSet().has(a.start)) return
    const units = this.visibleUnits()
    const next = units.find(u => u.start > a.start)
    if (next) { this.open(next.start, 0); return }
    const previous = [...units].reverse().find(u => u.start < a.start)
    if (previous) this.open(previous.start, 'end')
    else this.close()
  }


  private enter(): void {
    const a = this.active
    if (!a) return
    const unit = a.unit
    const lo = Math.min(a.anchor, a.focus)
    const hi = Math.max(a.anchor, a.focus)
    if (isMultiline(unit)) { this.enterMultiline(lo, hi); return }
    if (lo !== hi) { this.replaceRange(lo, hi, '', 'struct'); if (this.active) this.enter(); return }
    const { value, analysis } = a
    if (isList(unit)) {
      if (!value.trim()) {
        if (unit.indent > 0) { this.indent(-1); return }
        this.landDraft(unit.start, 1, [])
        return
      }
      const { left, right } = splitValueAt(analysis, value, lo)
      if (!left.trim()) {
        this.withLines(lines => {
          lines.splice(unit.start, 1, blankItemLike(unit), (unit.type === 'ordered' ? continuedPrefix(unit) : prefixOf(unit)) + value.replace(/^\s+/, ''))
          if (unit.type === 'ordered') renumberOrdered(lines, unit.start + 1)
        })
        this.open(unit.start + 1, 0)
        return
      }
      this.withLines(lines => {
        lines.splice(unit.start, 1, prefixOf(unit) + left.replace(/\s+$/, ''), continuedPrefix(unit) + right.replace(/^\s+/, ''))
        if (unit.type === 'ordered') renumberOrdered(lines, unit.start + 1)
      })
      this.open(unit.start + 1, 0)
      return
    }
    if (unit.type === 'heading') {
      const head = value.match(/^#{1,6}\s+/)?.[0] ?? ''
      if (!value.slice(head.length).trim()) { this.landDraft(unit.start, 1, []); return }
      const { left, right } = splitValueAt(analysis, value, Math.max(lo, head.length))
      if (!left.slice(head.length).trim()) {
        const before = this.adjacent(-1)
        const above = before && !before.hidden ? before.unit : undefined
        if (above && isList(above)) {
          this.withLines(lines => {
            lines.splice(above.end + 1, 0, continuedPrefix(above))
            if (above.type === 'ordered') renumberOrdered(lines, above.end + 1)
          })
          this.open(above.end + 1, 'end')
          return
        }
        this.landDraft(unit.start, 0, [])
        return
      }
      this.withLines(lines => { lines.splice(unit.start, 1, left.replace(/\s+$/, ''), `- [ ] ${right.replace(/^\s+/, '')}`) })
      this.open(unit.start + 1, 0)
    }
  }

  private enterMultiline(lo: number, hi: number): void {
    const a = this.active
    if (!a) return
    const unit = a.unit
    if (unit.type === 'code') { this.replaceRange(lo, hi, '\n', 'struct'); return }
    const value = a.value.slice(0, lo) + a.value.slice(hi)
    if (unit.type === 'para' && !value.trim()) return
    const lineStart = value.lastIndexOf('\n', lo - 1) + 1
    const newline = value.indexOf('\n', lo)
    const lineEnd = newline === -1 ? value.length : newline
    const current = value.slice(lineStart, lineEnd)
    const onLastLine = lineEnd === value.length
    if (unit.type === 'quote') {
      if (onLastLine && /^>\s?$/.test(current)) {
        const kept = value.slice(0, Math.max(0, lineStart - 1))
        this.landDraft(unit.start, a.span, kept.trim() ? linesFromEdit(unit, kept) : [])
        return
      }
      if (lo !== hi) { this.replaceRange(lo, hi, '\n> ', 'struct'); return }
      const at = Math.max(lo, lineStart + (current.match(/^>\s?/)?.[0].length ?? 0))
      this.replaceRange(at, at, '\n> ', 'struct')
      return
    }
    if (onLastLine && lineStart > 0 && current.trim() === '' && lo === hi) {
      this.landDraft(unit.start, a.span, linesFromEdit(unit, value.slice(0, lineStart - 1)))
      return
    }
    this.replaceRange(lo, hi, '\n', 'struct')
  }

  private softBreak(): void {
    const a = this.active
    if (!a) return
    const lo = Math.min(a.anchor, a.focus)
    const hi = Math.max(a.anchor, a.focus)
    if (a.unit.type === 'para' || a.unit.type === 'code') this.replaceRange(lo, hi, '\n', 'struct')
    else if (a.unit.type === 'quote') this.replaceRange(lo, hi, '\n> ', 'struct')
    else if (a.unit.type === 'heading') this.enter()
  }

  private landDraft(from: number, count: number, keep: readonly string[]): void {
    let at = from
    let pad = { above: false, below: false }
    this.withLines(lines => {
      lines.splice(from, count, ...keep)
      const base = from + keep.length
      const previous = lines[base - 1]
      const next = lines[base]
      const above = base > 0 && !!previous?.trim()
      const below = next !== undefined && !!next.trim() && !startsBlock(next)
      lines.splice(base, 0, ...(above ? [''] : []), '', ...(below ? [''] : []))
      at = base + (above ? 1 : 0)
      pad = { above, below }
    })
    this.open(at, 0)
    if (this.active?.start === at) this.active.pad = pad
  }

  private dropDraft(a: ActiveState, line = -1): number {
    if (a.stale || a.unit.type !== 'para' || a.value.trim() || (this.doc.lines[a.start] ?? 'x').trim() !== '') return line
    const lines = this.doc.lines.slice()
    let from = a.start
    let to = a.start
    if (a.pad?.above && from > 0 && !lines[from - 1].trim()) from--
    if (a.pad?.below && to + 1 < lines.length && !lines[to + 1].trim()) to++
    lines.splice(from, to - from + 1)
    let removed = to - from + 1
    if (from > 0 && !lines[from - 1].trim() && (from === lines.length || !lines[from].trim())) {
      lines.splice(from - 1, 1)
      removed++
    }
    this.doc.setLines(lines)
    return line > to ? line - removed : line
  }

  private indent(delta: -1 | 1): void {
    const a = this.active
    if (!a || !isList(a.unit)) return
    const keep = { anchor: a.anchor, focus: a.focus }
    const start = a.start
    this.withLines(lines => {
      lines[start] = delta > 0 ? `  ${lines[start]}` : lines[start].replace(/^ {1,2}/, '')
    })
    this.open(start, keep.anchor, keep.focus)
  }

  private removeEmptyUnit(unit: Unit): void {
    const previous = this.neighbour(-1)
    const next = this.neighbour(1)
    let removedAbove = 0
    this.withLines(lines => {
      const before = unit.start - 1
      const after = unit.end + 1
      const blankAround = before >= 0 && !lines[before].trim() && (after >= lines.length || !lines[after].trim())
      const from = blankAround ? before : unit.start
      removedAbove = unit.start - from
      lines.splice(from, unit.end - from + 1)
    })
    if (previous) this.open(previous.start, 'end')
    else if (next) this.open(next.start - (unit.end - unit.start + 1) - removedAbove, 0)
    else this.close()
  }

  private backspaceAtStart(): void {
    const a = this.active
    if (!a) return
    const unit = a.unit
    if (isList(unit)) {
      if (unit.indent > 0) { this.indent(-1); return }
      if (!a.value.trim()) { this.removeEmptyUnit(unit); return }
      this.withLines(lines => { lines[unit.start] = a.value })
      this.open(unit.start, 0)
      return
    }
    if (unit.type === 'heading' || unit.type === 'quote') {
      this.withLines(lines => {
        lines.splice(unit.start, unit.end - unit.start + 1, ...a.value.split('\n').map(line => line.replace(/^(#{1,6}\s+|>\s?)/, '')))
      })
      this.open(unit.start, 0)
      return
    }
    if (unit.type !== 'para') return
    const before = this.adjacent(-1)
    const previous = before?.unit
    if (!previous) {
      if (unit.start === 0) return
      const gap = unit.start
      this.withLines(lines => { lines.splice(0, gap) })
      this.open(0, 0)
      return
    }
    if (previous.type === 'code' || before?.hidden) {
      const gap = unit.start - previous.end - 1
      if (!gap) return
      this.withLines(lines => { lines.splice(previous.end + 1, gap) })
      this.open(unit.start - gap, 0)
      return
    }
    const previousValue = editValueOf(previous, this.doc.lines)
    const appended = isMultiline(previous) ? a.value : a.value.split('\n').join(' ')
    this.withLines(lines => {
      lines.splice(previous.start, unit.end - previous.start + 1, ...linesFromEdit(previous, previousValue + appended))
    })
    this.open(previous.start, previousValue.length)
  }

  private deleteAtEnd(): void {
    const a = this.active
    if (!a) return
    const unit = a.unit
    if (unit.type === 'code') return
    const after = this.adjacent(1)
    const next = after?.unit
    if (!next) return
    const keep = a.focus
    if (next.type === 'code' || after?.hidden) {
      const gap = next.start - unit.end - 1
      if (!gap) return
      this.withLines(lines => { lines.splice(unit.end + 1, gap) })
      this.open(unit.start, keep)
      return
    }
    const raw = editValueOf(next, this.doc.lines)
    const bare = next.type === 'heading' || next.type === 'quote'
      ? raw.split('\n').map(line => line.replace(/^(#{1,6}\s+|>\s?)/, '')).join('\n')
      : raw
    const appended = isMultiline(unit) ? bare : bare.split('\n').join(' ')
    this.withLines(lines => {
      lines.splice(unit.start, next.end - unit.start + 1, ...linesFromEdit(unit, a.value + appended))
    })
    this.open(unit.start, keep)
  }

  private pasteLines(text: string): boolean {
    const a = this.active
    if (!a || !isList(a.unit) || !text.includes('\n')) return false
    const unit = a.unit
    const pasted = text.replace(/\r\n/g, '\n').split('\n').filter(line => line.trim())
    if (pasted.length < 2) return false
    const lo = Math.min(a.anchor, a.focus)
    const hi = Math.max(a.anchor, a.focus)
    const head = a.value.slice(0, lo)
    const tail = a.value.slice(hi)
    const LIST = /^\s*([-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/
    const rest = pasted.slice(1).map(line => (LIST.test(line) ? line : continuedPrefix(unit) + line.trim()))
    const lastIndex = rest.length - 1
    const caretInLast = rest[lastIndex].length
    rest[lastIndex] = rest[lastIndex] + tail
    this.withLines(lines => {
      lines.splice(unit.start, 1, prefixOf(unit) + head + pasted[0].replace(LIST, ''), ...rest)
    })
    const lastLine = unit.start + rest.length
    const lastUnit = parseUnits(this.doc.lines).find(u => u.start === lastLine)
    if (lastUnit) {
      const prefixLength = isList(lastUnit) ? this.doc.lines[lastLine].length - editValueOf(lastUnit, this.doc.lines).length : 0
      this.open(lastLine, Math.max(0, caretInLast - prefixLength))
    }
    return true
  }

  toggleTask(line: number): void {
    const keep = this.active ? { start: this.active.start, anchor: this.active.anchor, focus: this.active.focus } : null
    this.withLines(lines => {
      lines[line] = lines[line].replace(/\[( |x|X)\]/, mark => (mark === '[ ]' ? '[x]' : '[ ]'))
    })
    if (keep) this.open(keep.start, keep.anchor, keep.focus)
    else this.dom.commit()
  }

  insertAfterLastTask(): void {
    if (this.active) this.dropDraft(this.active)
    const units = parseUnits(this.doc.lines)
    const lastTask = [...units].reverse().find(u => u.type === 'task')
    const at = lastTask ? lastTask.end + 1 : this.doc.lines.length
    const marker = lastTask && isList(lastTask) ? lastTask.marker : '-'
    const indent = lastTask && isList(lastTask) ? ' '.repeat(lastTask.indent) : ''
    this.withLines(lines => {
      if (!lastTask && lines.length && lines[lines.length - 1].trim()) lines.push('')
      lines.splice(lastTask ? at : lines.length, 0, `${indent}${marker} [ ] `)
    })
    const inserted = parseUnits(this.doc.lines).find(u => u.type === 'task' && u.start >= (lastTask ? at : 0) && editValueOf(u, this.doc.lines) === '')
    if (inserted) this.open(inserted.start, 'end')
  }

  private toggleMark(kind: MarkKind): void {
    const a = this.active
    if (!a) return
    const mark = MARK_OF[kind]
    const L = mark.length
    const analysis = analyzeUnit(a.unit, a.value)
    const v = a.value
    let lo = Math.min(a.anchor, a.focus)
    let hi = Math.max(a.anchor, a.focus)
    const groups = analysis.groups.filter(g => g.kind === kind)
    if (lo === hi) {
      const inner = groups.find(g => g.start < lo && lo < g.end)
      if (inner && (lo === inner.end - L || lo === inner.start + L)) {
        a.anchor = a.focus = a.sticky = lo === inner.end - L ? inner.end : inner.start
        this.refresh(true)
        return
      }
      const outer = groups.find(g => g.end === lo || g.start === lo)
      if (outer) {
        a.anchor = a.focus = a.sticky = outer.end === lo ? outer.end - L : outer.start + L
        this.refresh(true)
        return
      }
      this.record('struct')
      if (inner) {
        a.value = v.slice(0, inner.start) + v.slice(inner.start + L, inner.end - L) + v.slice(inner.end)
        a.anchor = a.focus = lo - L
      } else {
        a.value = v.slice(0, lo) + mark + mark + v.slice(lo)
        a.anchor = a.focus = a.freshPair = lo + L
      }
      this.writeThrough()
      this.refresh(true)
      return
    }
    while (lo < hi && /\s/.test(v[lo])) lo++
    while (hi > lo && /\s/.test(v[hi - 1])) hi--
    for (let grew = true; grew;) {
      grew = false
      for (const g of analysis.groups) {
        if (g.kind === 'prefix' || g.kind === 'escape') continue
        const inLo = g.start < lo && lo < g.end
        const inHi = g.start < hi && hi < g.end
        if (inLo !== inHi) {
          const nlo = Math.min(lo, g.start)
          const nhi = Math.max(hi, g.end)
          if (nlo !== lo || nhi !== hi) { lo = nlo; hi = nhi; grew = true }
        }
      }
    }
    this.record('struct')
    const same = groups.find(g => (g.start === lo && g.end === hi) || (g.start + L === lo && g.end - L === hi))
    if (same) {
      a.value = v.slice(0, same.start) + v.slice(same.start + L, same.end - L) + v.slice(same.end)
      a.anchor = same.start
      a.focus = same.end - 2 * L
    } else {
      a.value = v.slice(0, lo) + mark + v.slice(lo, hi) + mark + v.slice(hi)
      a.anchor = lo + L
      a.focus = hi + L
    }
    this.writeThrough()
    this.refresh(true)
  }

  private undoRedo(redo: boolean): void {
    const current: HistoryEntry = { lines: this.doc.lines.slice(), caret: this.caretMemo() }
    const entry = redo ? this.history.redo(current) : this.history.undo(current)
    if (!entry) return
    if (this.active) this.active.stale = true
    this.doc.setLines(entry.lines)
    const caret = entry.caret
    if (caret && parseUnits(this.doc.lines, caret.start).some(u => u.start === caret.start)) this.open(caret.start, caret.anchor, caret.focus)
    else this.close()
  }


  private moveHorizontal(direction: 'forward' | 'backward', granularity: 'character' | 'word' | 'lineboundary', extend: boolean): void {
    const a = this.active
    const ed = this.editor()
    const selection = getSelection()
    if (!a || !ed || !selection) return
    a.goalX = undefined
    a.sticky = undefined
    if (!extend && a.anchor !== a.focus && granularity === 'character') {
      a.anchor = a.focus = direction === 'forward' ? Math.max(a.anchor, a.focus) : Math.min(a.anchor, a.focus)
      this.refresh(false)
      return
    }
    const before = sourceToView(a.vis, a.focus)
    const modify = (selection as Selection & { modify?: (alter: string, direction: string, granularity: string) => void }).modify
    modify?.call(selection, extend ? 'extend' : 'move', direction, granularity)
    const viewOffset = selection.focusNode && ed.contains(selection.focusNode)
      ? viewOffsetOf(ed, selection.focusNode, selection.focusOffset)
      : before
    if (viewOffset === before && granularity !== 'lineboundary') {
      const target = this.neighbour(direction === 'forward' ? 1 : -1)
      if (!extend && target) { this.open(target.start, direction === 'forward' ? 0 : 'end'); return }
      this.applySelection()
      return
    }
    const bias: Bias = granularity === 'lineboundary' ? 'high' : direction === 'forward' ? 'low' : 'high'
    a.focus = this.resolve(a, viewOffset, bias)
    if (!extend) a.anchor = a.focus
    this.refresh(false)
  }

  private withResting<T>(measure: (clone: HTMLElement, vis: readonly number[], analysis: Analysis) => T): T | null {
    const a = this.active
    const ed = this.editor()
    if (!a || !ed || !ed.parentNode) return null
    const analysis = analyzeUnit(a.unit, a.value)
    const painted = paint(analysis, new Set(), null, this.options.classes)
    const clone = ed.cloneNode(false) as HTMLElement
    clone.removeAttribute('contenteditable')
    clone.setAttribute('aria-hidden', 'true')
    clone.innerHTML = painted.html + (a.value.endsWith('\n') ? '<br>' : '')
    Object.assign(clone.style, {
      position: 'absolute', left: `${ed.offsetLeft}px`, top: `${ed.offsetTop}px`, width: `${ed.offsetWidth}px`,
      margin: '0', opacity: '0', zIndex: '50',
    })
    ed.parentNode.insertBefore(clone, ed.nextSibling)
    try {
      return measure(clone, painted.vis, analysis)
    } finally {
      clone.remove()
    }
  }

  private moveVertical(up: boolean, extend: boolean): void {
    const a = this.active
    const ed = this.editor()
    if (!a || !ed) return
    ed.scrollIntoView({ block: 'nearest' })
    const goalValid = a.goalX !== undefined && a.goalFor === a.focus
    const measured = this.withResting((clone, vis, analysis) => {
      const caret = rectAt(clone, sourceToView(vis, a.focus))
      const lineHeight = lineHeightOf(clone)
      const box = clone.getBoundingClientRect()
      const x = goalValid ? (a.goalX as number) : caret.left
      const y = up ? caret.top - lineHeight / 2 : caret.bottom + lineHeight / 2
      if (y > box.top + 2 && y < box.bottom - 2) {
        const viewOffset = offsetAtPoint(clone, x, y)
        const length = a.value.length
        const focus = viewOffset === Number.POSITIVE_INFINITY
          ? length
          : this.options.mode() === 'none'
            ? canonicalPosition(analysis, vis, length, viewOffset)
            : viewToSource(vis, length, viewOffset, 'low')
        return { x, focus }
      }
      return { x, focus: undefined as number | undefined }
    })
    if (!measured) return
    if (measured.focus !== undefined) {
      a.focus = measured.focus
      if (!extend) a.anchor = a.focus
      this.refresh(false)
      a.goalX = measured.x
      a.goalFor = a.focus
      return
    }
    if (extend) {
      a.focus = up ? 0 : a.value.length
      this.refresh(false)
      return
    }
    const target = this.neighbour(up ? -1 : 1)
    if (!target) { a.goalX = measured.x; a.goalFor = a.focus; return }
    this.moveToUnit(target, measured.x, up ? 'bottom' : 'top')
  }

  private moveToUnit(target: Unit, x: number, edge: 'top' | 'bottom'): void {
    const element = this.dom.unitContent(target.start)
    if (!element) { this.open(target.start, edge === 'bottom' ? 'end' : 0); return }
    element.scrollIntoView({ block: 'nearest' })
    const box = element.getBoundingClientRect()
    const viewOffset = offsetAtPoint(element, x, edge === 'bottom' ? box.bottom - 4 : box.top + 4)
    this.open(target.start, this.restingCaret(target, viewOffset))
    if (this.active) { this.active.goalX = x; this.active.goalFor = this.active.focus }
  }

  private restingCaret(unit: Unit, viewOffset: number): number {
    const value = editValueOf(unit, this.doc.lines)
    if (viewOffset === Number.POSITIVE_INFINITY) return value.length
    const analysis = analyzeUnit(unit, value)
    const { vis } = paint(analysis, new Set(), null, this.options.classes)
    return this.options.mode() === 'none'
      ? canonicalPosition(analysis, vis, value.length, viewOffset)
      : viewToSource(vis, value.length, viewOffset, 'low')
  }

  private moveDocumentEdge(toEnd: boolean, extend: boolean): void {
    const a = this.active
    if (!a) return
    if (extend) { a.focus = toEnd ? a.value.length : 0; a.goalX = undefined; this.refresh(false); return }
    const units = this.visibleUnits()
    const target = toEnd ? units[units.length - 1] : units[0]
    if (target) this.open(target.start, toEnd ? 'end' : 0)
  }


  handleKeyDown(event: KeyboardEvent): boolean {
    const a = this.active
    if (!a) return false
    if (a.composing || event.isComposing || event.keyCode === 229) return false
    const mod = event.metaKey || event.ctrlKey
    const key = event.key
    if (key !== 'ArrowUp' && key !== 'ArrowDown') a.goalX = undefined
    const run = (action: () => void): boolean => { event.preventDefault(); action(); return true }
    switch (key) {
      case 'ArrowLeft':
        return run(() => this.moveHorizontal('backward', mod ? 'lineboundary' : event.altKey ? 'word' : 'character', event.shiftKey))
      case 'ArrowRight':
        return run(() => this.moveHorizontal('forward', mod ? 'lineboundary' : event.altKey ? 'word' : 'character', event.shiftKey))
      case 'ArrowUp':
        return run(() => (mod ? this.moveDocumentEdge(false, event.shiftKey) : this.moveVertical(true, event.shiftKey)))
      case 'ArrowDown':
        return run(() => (mod ? this.moveDocumentEdge(true, event.shiftKey) : this.moveVertical(false, event.shiftKey)))
      case 'Home':
        return run(() => this.moveHorizontal('backward', 'lineboundary', event.shiftKey))
      case 'End':
        return run(() => this.moveHorizontal('forward', 'lineboundary', event.shiftKey))
      case 'Escape':
        return run(() => this.close())
      case 'Enter':
        return run(() => {
          if (mod) this.close()
          else if (event.shiftKey) this.softBreak()
          else this.enter()
        })
      case 'Tab':
        if (!isList(a.unit)) return false
        return run(() => this.indent(event.shiftKey ? -1 : 1))
    }
    if (mod && !event.altKey) {
      const lower = key.toLowerCase()
      if (lower === 'z') return run(() => this.undoRedo(event.shiftKey))
      if (lower === 'b') return run(() => this.toggleMark('strong'))
      if (lower === 'i') return run(() => this.toggleMark('emphasis'))
      if (lower === 'e') return run(() => this.toggleMark('code'))
      if (lower === 'a') return run(() => { a.anchor = 0; a.focus = a.value.length; this.refresh(false) })
    }
    return false
  }

  handleBeforeInput(event: InputEvent): void {
    const a = this.active
    if (!a || a.composing || /Composition/.test(event.inputType)) return
    event.preventDefault()
    const lo = Math.min(a.anchor, a.focus)
    const hi = Math.max(a.anchor, a.focus)
    const ed = this.editor()
    const extendTo = (direction: 'forward' | 'backward', granularity: string): number => {
      const selection = getSelection()
      const modify = (selection as Selection & { modify?: (alter: string, direction: string, granularity: string) => void } | null)?.modify
      if (!selection || !modify || !ed) return a.focus
      modify.call(selection, 'extend', direction, granularity)
      const viewOffset = selection.focusNode && ed.contains(selection.focusNode) ? viewOffsetOf(ed, selection.focusNode, selection.focusOffset) : sourceToView(a.vis, a.focus)
      const position = this.resolve(a, viewOffset, direction === 'forward' ? 'low' : 'high')
      this.applySelection()
      return position
    }
    const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
    switch (event.inputType) {
      case 'insertText':
      case 'insertReplacementText':
        this.replaceRange(lo, hi, text)
        return
      case 'insertFromPaste':
      case 'insertFromDrop':
        if (!this.pasteLines(text)) this.replaceRange(lo, hi, text, 'struct')
        return
      case 'insertLineBreak':
        this.softBreak()
        return
      case 'insertParagraph':
        this.enter()
        return
      case 'deleteContentBackward': {
        if (lo !== hi) { this.replaceRange(lo, hi, ''); return }
        const prefix = a.analysis.groups.find(g => g.kind === 'prefix' && g.start === 0)
        if (prefix && a.focus <= prefix.end) { this.backspaceAtStart(); return }
        const cluster = this.visibleCluster(a, -1)
        if (cluster) this.replaceRange(cluster[0], cluster[1], '')
        else this.backspaceAtStart()
        return
      }
      case 'deleteContentForward': {
        if (lo !== hi) { this.replaceRange(lo, hi, ''); return }
        const cluster = this.visibleCluster(a, 1)
        if (cluster) this.replaceRange(cluster[0], cluster[1], '')
        else this.deleteAtEnd()
        return
      }
      case 'deleteWordBackward':
      case 'deleteSoftLineBackward':
      case 'deleteHardLineBackward': {
        if (lo !== hi) { this.replaceRange(lo, hi, ''); return }
        const position = extendTo('backward', event.inputType === 'deleteWordBackward' ? 'word' : 'lineboundary')
        if (position < lo) this.replaceRange(position, lo, '')
        else this.backspaceAtStart()
        return
      }
      case 'deleteWordForward':
      case 'deleteSoftLineForward':
      case 'deleteHardLineForward': {
        if (lo !== hi) { this.replaceRange(lo, hi, ''); return }
        const position = extendTo('forward', event.inputType === 'deleteWordForward' ? 'word' : 'lineboundary')
        if (position > hi) this.replaceRange(hi, position, '')
        else this.deleteAtEnd()
        return
      }
      case 'historyUndo':
        this.undoRedo(false)
        return
      case 'historyRedo':
        this.undoRedo(true)
        return
    }
  }

  handleInput(): void {
    if (this.active && !this.active.composing) this.refresh(true)
  }

  handleCompositionStart(): void {
    const a = this.active
    if (!a) return
    a.composing = true
    a.compositionRange = [Math.min(a.anchor, a.focus), Math.max(a.anchor, a.focus)]
  }

  handleCompositionEnd(data: string): void {
    const a = this.active
    if (!a) return
    a.composing = false
    const [from, to] = a.compositionRange ?? [a.focus, a.focus]
    this.replaceRange(from, to, data, 'struct')
  }

  selectedText(): string | null {
    const a = this.active
    return a ? a.value.slice(Math.min(a.anchor, a.focus), Math.max(a.anchor, a.focus)) : null
  }

  cutSelection(): void {
    const a = this.active
    if (!a) return
    this.replaceRange(Math.min(a.anchor, a.focus), Math.max(a.anchor, a.focus), '', 'struct')
  }

  handlePointerDown(event: MouseEvent, unitStart: number | null): boolean {
    if (event.button !== 0 || unitStart === null) {
      if (this.active && unitStart === null) { this.close(); return true }
      return false
    }
    const element = this.dom.unitContent(unitStart)
    if (!element) return false
    const viewOffset = offsetAtPoint(element, event.clientX, event.clientY)
    const a = this.active
    if (a && a.start === unitStart) {
      a.focus = a.anchor = this.resolve(a, viewOffset, 'low')
      a.goalX = undefined
      a.sticky = undefined
      a.pointer = true
      a.dragFrom = a.anchor
      this.refresh(false)
      return true
    }
    const unit = parseUnits(this.doc.lines).find(u => u.start === unitStart)
    if (!unit) return false
    this.open(unitStart, this.restingCaret(unit, viewOffset))
    if (this.active) { this.active.pointer = true; this.active.dragFrom = this.active.anchor }
    return true
  }

  handlePointerMove(event: MouseEvent): void {
    const a = this.active
    const ed = this.editor()
    if (!a || !ed || !a.pointer || !(event.buttons & 1)) return
    const focus = this.resolve(a, offsetAtPoint(ed, event.clientX, event.clientY), 'low')
    if (focus === a.focus) return
    a.anchor = a.dragFrom
    a.focus = focus
    this.applySelection()
  }

  handlePointerUp(): void {
    const a = this.active
    if (a?.pointer) { a.pointer = false; this.refresh(false) }
  }

  handleSelectionChange(): void {
    const a = this.active
    const ed = this.editor()
    const selection = getSelection()
    if (!a || !ed || !selection || this.applying || a.composing || a.pointer) return
    if (!selection.focusNode || !ed.contains(selection.focusNode) || !selection.anchorNode || !ed.contains(selection.anchorNode)) return
    const focus = this.resolve(a, viewOffsetOf(ed, selection.focusNode, selection.focusOffset), 'low')
    const anchor = selection.isCollapsed ? focus : this.resolve(a, viewOffsetOf(ed, selection.anchorNode, selection.anchorOffset), 'low')
    if (focus === a.focus && anchor === a.anchor) return
    if (sourceToView(a.vis, focus) === sourceToView(a.vis, a.focus) && sourceToView(a.vis, anchor) === sourceToView(a.vis, a.anchor)) return
    a.focus = focus
    a.anchor = anchor
    a.goalX = undefined
    this.refresh(false)
  }


  private rebaseAfterServerChange(previous: readonly string[]): void {
    this.history.clear()
    const a = this.active
    if (!a) return
    a.stale = true
    const lostEdits = this.doc.takeLostEdits()
    const mine = previous.slice(a.start, a.start + a.span)
    const found = locate(this.doc.lines, { start: a.start, expect: mine, lines: mine })
    if (found.ok) {
      const unit = parseUnits(this.doc.lines).find(u => u.start === found.start)
      if (unit) {
        a.start = found.start
        a.unit = unit
        this.options.onActiveChange?.(a.start)
        this.dom.commit()
        this.refresh(true)
        return
      }
    }
    const text = a.value.trim()
    if (lostEdits && text && !this.doc.lines.some(line => line.includes(text))) {
      const lines = this.doc.lines.slice()
      const at = Math.min(a.start, lines.length)
      lines.splice(at, 0, ...linesFromEdit(a.unit, a.value))
      a.start = at
      this.doc.setLines(lines)
      this.options.onActiveChange?.(a.start)
      this.dom.commit()
      this.refresh(true)
      return
    }
    const units = this.visibleUnits()
    const target = units.find(u => u.end >= a.start) ?? units[units.length - 1]
    const focus = a.focus
    this.dom.commit()
    if (target) this.open(target.start, focus)
    else this.close()
  }

}
