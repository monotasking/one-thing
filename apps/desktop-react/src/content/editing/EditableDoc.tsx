import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactElement, ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ChevronRight } from '../../components/icons'
import { LINE_CHANGED_MS } from '../../components/motion'
import { ButtonBase } from '../../ui/ButtonBase'
import { Checkbox } from '../../ui/Checkbox'
import headingStyles from '../blocks/kinds/heading/Heading.module.css'
import listStyles from '../blocks/kinds/list/List.module.css'
import paragraphStyles from '../blocks/kinds/paragraph/Paragraph.module.css'
import quoteStyles from '../blocks/kinds/quote/Quote.module.css'
import inlineStyles from '../blocks/inline/InlineRun.module.css'
import shellStyles from '../blocks/shell/BlockShell.module.css'
import { CaretController, type EditorDom } from './caret-controller'
import type { EditorDocument } from './editor-document'
import type { FoldRow } from './fold-row'
import { initialLineIds, nextLineIds, type LineIdentity } from './line-ids'
import type { PaintClasses } from './paint'
import type { RevealMode } from './reveal'
import { isList, parseUnits, type ListUnit, type Unit } from './units'
import s from './EditableDoc.module.css'


export interface EditableDocProps {
  readonly document: EditorDocument
  readonly mode: RevealMode
  readonly label: string
  readonly addLabel: string
  readonly checkLabel: (done: boolean) => string
  readonly density?: 'drawer' | 'panel'
  readonly onEditingChange?: (editing: boolean) => void
  readonly controllerRef?: { current: CaretController | null }
  readonly hidden?: ReadonlySet<number>
  readonly folds?: readonly FoldRow[]
  readonly headingFolds?: ReadonlyMap<number, HeadingFold>
}

export interface HeadingFold {
  readonly folded: boolean
  readonly label: string
  readonly onToggle: () => void
}

const NO_HIDDEN: ReadonlySet<number> = new Set()
const NO_FOLDS: readonly FoldRow[] = []
const NO_HEADING_FOLDS: ReadonlyMap<number, HeadingFold> = new Map()

interface CachedRow {
  readonly unit: Unit
  readonly text: string
  readonly active: boolean
  readonly changed: boolean
  readonly html: string
  readonly fold: HeadingFold | undefined
  readonly register: UnitRowProps['register']
  readonly onToggle: UnitRowProps['onToggle']
  readonly checkLabel: UnitRowProps['checkLabel']
  readonly element: ReactElement
}

const PAINT_CLASSES: PaintClasses = {
  code: inlineStyles.code,
  link: inlineStyles.link,
  mark: s.mark,
  url: s.url,
  current: s.current,
}

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ')
}

const INDENT_CLASS = ['', s.indent1, s.indent2, s.indent3]

interface UnitRowProps {
  readonly unit: Unit
  readonly slot: RowSlot
  readonly text: string
  readonly active: boolean
  readonly changed: boolean
  readonly html: string
  readonly register: (id: string, element: HTMLElement | null) => void
  readonly onToggle: (line: number) => void
  readonly checkLabel: (done: boolean) => string
  readonly fold?: HeadingFold
}

interface RowSlot {
  readonly id: string
  start: number
}

function nearestScroller(from: HTMLElement | null): HTMLElement | null {
  for (let el = from?.parentElement ?? null; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return el
  }
  return (document.scrollingElement as HTMLElement | null) ?? null
}

const UnitRow = memo(function UnitRow({ unit, slot, active, changed, html, register, onToggle, checkLabel, fold }: UnitRowProps) {
  const contentRef = useRef<HTMLElement | null>(null)
  const setContent = useCallback((element: HTMLElement | null) => {
    contentRef.current = element
    register(slot.id, element)
  }, [register, slot])

  useLayoutEffect(() => {
    if (!active && contentRef.current) contentRef.current.innerHTML = html || '​'
  }, [active, html])

  const content = (
    <div
      ref={setContent}
      className={cx(s.content, unit.type === 'code' && s.codeBody, changed && s.changed)}
      contentEditable={active ? 'true' : undefined}
      suppressContentEditableWarning
      role={active ? 'textbox' : undefined}
      aria-multiline={active ? unit.type === 'para' || unit.type === 'quote' || unit.type === 'code' : undefined}
      spellCheck={false}
      data-focus-ring="none"
    />
  )

  switch (unit.type) {
    case 'heading':
      return (
        <div className={cx(headingStyles[`h${unit.level}`], s.unit, fold && s.foldable)} data-prose={`h${unit.level}`} data-unit={slot.start} data-active={active} data-folded={fold?.folded}>
          {fold && (
            <ButtonBase className={s.headingFold} data-fold={`heading:${slot.id}`} aria-expanded={!fold.folded} aria-label={fold.label} onClick={fold.onToggle}>
              <ChevronRight className={s.foldIcon} data-open={!fold.folded} strokeWidth={1.75} aria-hidden="true" />
            </ButtonBase>
          )}
          {content}
        </div>
      )
    case 'quote':
      return (
        <blockquote className={cx(quoteStyles.quote, s.unit)} data-prose="text" data-unit={slot.start} data-active={active}>
          {content}
        </blockquote>
      )
    case 'code':
      return (
        <div className={cx(shellStyles.block, s.codeCard, s.unit)} data-prose="object" data-unit={slot.start} data-active={active}>
          {content}
        </div>
      )
    case 'para':
      return (
        <div className={cx(paragraphStyles.paragraph, s.unit)} data-prose="text" data-unit={slot.start} data-active={active}>
          {content}
        </div>
      )
    default: {
      const item = unit as ListUnit
      const task = item.type === 'task'
      return (
        <li
          className={cx(listStyles.item, s.item, s.unit, task && s.task, item.done && s.done, INDENT_CLASS[Math.min(3, Math.floor(item.indent / 2))])}
          value={item.type === 'ordered' ? item.num : undefined}
          data-unit={slot.start}
          data-active={active}
        >
          {content}
          
          {task && (active || item.content.trim() !== '') && (
            <span className={s.check} data-check="">
              <Checkbox checked={item.done} onChange={() => onToggle(slot.start)} label={checkLabel(item.done)} />
            </span>
          )}
        </li>
      )
    }
  }
}, (a, b) => a.text === b.text && a.active === b.active && a.changed === b.changed && a.html === b.html
  && a.unit.type === b.unit.type && a.slot === b.slot && a.checkLabel === b.checkLabel
  && a.fold?.folded === b.fold?.folded && a.fold?.label === b.fold?.label)

export function EditableDoc({ document, mode, label, addLabel, checkLabel, density = 'panel', onEditingChange, controllerRef, hidden = NO_HIDDEN, folds = NO_FOLDS, headingFolds = NO_HEADING_FOLDS }: EditableDocProps): ReactNode {
  const lines = useSyncExternalStore(
    useCallback((notify: () => void) => document.subscribe(notify), [document]),
    () => document.lines,
  )
  const [activeStart, setActiveStart] = useState<number | null>(null)
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const contents = useRef(new Map<string, HTMLElement>())
  const identity = useRef<LineIdentity | null>(null)
  const slots = useRef(new Map<string, RowSlot>())
  const modeRef = useRef(mode)
  modeRef.current = mode
  const editingRef = useRef(onEditingChange)
  editingRef.current = onEditingChange
  const lingering = useRef(new Map<number, number>())
  const lingerTimers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const hiddenRef = useRef<ReadonlySet<number>>(NO_HIDDEN)

  const register = useCallback((id: string, element: HTMLElement | null) => {
    if (element) contents.current.set(id, element)
    else if (contents.current.get(id)?.isConnected === false) contents.current.delete(id)
  }, [])

  const controller = useMemo(() => {
    const dom: EditorDom = {
      unitContent: start => {
        const id = identity.current?.ids[start]
        const element = id === undefined ? undefined : contents.current.get(id)
        return element?.isConnected ? element : null
      },
      scroller: () => nearestScroller(containerRef.current),
      commit: () => flushSync(() => bump()),
    }
    return new CaretController(document, dom, {
      mode: () => modeRef.current,
      hidden: () => hiddenRef.current,
      classes: PAINT_CLASSES,
      onActiveChange: start => {
        setActiveStart(start)
        editingRef.current?.(start !== null)
      },
    })
  }, [document])

  useEffect(() => controller.attach(), [controller])

  useEffect(() => {
    const timers = lingerTimers.current
    return () => { for (const timer of timers) clearTimeout(timer); timers.clear() }
  }, [])

  useEffect(() => {
    if (controller.activeStart === null || !hiddenRef.current.has(controller.activeStart)) return
    queueMicrotask(() => controller.ensureVisible())
  })

  useEffect(() => {
    if (!controllerRef) return undefined
    controllerRef.current = controller
    return () => { if (controllerRef.current === controller) controllerRef.current = null }
  }, [controller, controllerRef])

  useLayoutEffect(() => {
    for (const [id, element] of contents.current) {
      const slot = slots.current.get(id)
      const row = element.parentElement
      if (slot && row && row.dataset.unit !== String(slot.start)) row.dataset.unit = String(slot.start)
    }
  })

  useLayoutEffect(() => { controller.repaint() }, [controller, mode])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined
    const onBeforeInput = (event: Event) => controller.handleBeforeInput(event as InputEvent)
    const onSelection = () => controller.handleSelectionChange()
    const onMove = (event: MouseEvent) => controller.handlePointerMove(event)
    const onUp = () => controller.handlePointerUp()
    const onOutside = (event: MouseEvent) => {
      if (controller.activeStart === null) return
      if (event.target instanceof Node && container.contains(event.target)) return
      controller.close()
    }
    container.addEventListener('beforeinput', onBeforeInput)
    globalThis.document.addEventListener('selectionchange', onSelection)
    globalThis.document.addEventListener('mousemove', onMove)
    globalThis.document.addEventListener('mouseup', onUp)
    globalThis.document.addEventListener('mousedown', onOutside, true)
    return () => {
      container.removeEventListener('beforeinput', onBeforeInput)
      globalThis.document.removeEventListener('selectionchange', onSelection)
      globalThis.document.removeEventListener('mousemove', onMove)
      globalThis.document.removeEventListener('mouseup', onUp)
      globalThis.document.removeEventListener('mousedown', onOutside, true)
    }
  }, [controller])

  const draft = controller.draftLine
  const units = useMemo(() => parseUnits(lines, draft), [lines, draft])
  const rowCache = useRef(new Map<string, CachedRow>())
  identity.current = identity.current ? nextLineIds(identity.current, lines) : initialLineIds(lines)
  const lineIds = identity.current.ids
  const now = Date.now()
  for (const [line, at] of document.recentlyChanged) if (now - at > LINE_CHANGED_MS) document.recentlyChanged.delete(line)
  for (const [line, at] of lingering.current) if (now - at >= LINE_CHANGED_MS) lingering.current.delete(line)
  const effectiveHidden = lingering.current.size && hidden.size
    ? new Set([...hidden].filter(line => !lingering.current.has(line)))
    : hidden
  hiddenRef.current = effectiveHidden
  const visibleUnits = effectiveHidden.size ? units.filter(u => !effectiveHidden.has(u.start)) : units

  const onMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('[data-check]') || target.closest('[data-add]') || target.closest('[data-fold]')) return
    const row = target.closest<HTMLElement>('[data-unit]') ?? nearestRow(containerRef.current, event.clientY)
    const handled = controller.handlePointerDown(event.nativeEvent, row ? Number(row.dataset.unit) : null)
    if (handled) event.preventDefault()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (controller.activeStart === null) {
      if (event.target !== containerRef.current) return
      if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const target = event.key === 'ArrowUp' ? visibleUnits[visibleUnits.length - 1] : visibleUnits[0]
        if (target) { event.preventDefault(); controller.open(target.start, event.key === 'ArrowUp' ? 'end' : 0) }
      }
      return
    }
    controller.handleKeyDown(event.nativeEvent)
  }

  const onToggle = useCallback((line: number) => {
    lingering.current.set(line, Date.now())
    const timer = setTimeout(() => { lingerTimers.current.delete(timer); bump() }, LINE_CHANGED_MS)
    lingerTimers.current.add(timer)
    controller.toggleTask(line)
  }, [controller])

  const foldsAt = new Map<number, FoldRow[]>()
  const lastLine = units.length ? units[units.length - 1].start : -1
  for (const fold of folds) {
    const at = fold.at > lastLine ? Number.POSITIVE_INFINITY : fold.at
    foldsAt.set(at, [...(foldsAt.get(at) ?? []), fold])
  }
  const foldRow = (fold: FoldRow) => (
    <ButtonBase
      key={`fold:${fold.key}`}
      className={cx(s.fold, INDENT_CLASS[Math.min(3, fold.depth ?? 0)])}
      data-fold={fold.key}
      aria-expanded={fold.open}
      onClick={fold.onToggle}
    >
      <ChevronRight className={s.foldIcon} data-open={fold.open} strokeWidth={1.75} aria-hidden="true" />
      {fold.label}
    </ButtonBase>
  )

  const rows: ReactNode[] = []
  const nextRowCache = new Map<string, CachedRow>()
  const nextSlots = new Map<string, RowSlot>()
  const emitFolds = (line: number) => { for (const fold of foldsAt.get(line) ?? []) rows.push(foldRow(fold)) }
  for (let index = 0; index < units.length;) {
    const unit = units[index]
    emitFolds(unit.start)
    const row = (u: Unit) => {
      const id = lineIds[u.start]
      const key = `${id}:${u.type}`
      const slot = slots.current.get(id) ?? { id, start: u.start }
      slot.start = u.start
      nextSlots.set(id, slot)
      const text = u.start === u.end ? lines[u.start] : lines.slice(u.start, u.end + 1).join('\n')
      const active = activeStart === u.start
      const changed = document.recentlyChanged.has(u.start)
      const html = controller.restingHtml(u, lines)
      const fold = headingFolds.get(u.start)
      const hit = rowCache.current.get(key)
      if (hit && hit.text === text && hit.active === active
        && hit.changed === changed && hit.html === html && hit.register === register && hit.onToggle === onToggle
        && hit.checkLabel === checkLabel && hit.fold?.folded === fold?.folded && hit.fold?.label === fold?.label) {
        nextRowCache.set(key, hit)
        return hit.element
      }
      const element = (
        <UnitRow
          key={key}
          unit={u}
          slot={slot}
          text={text}
          active={active}
          changed={changed}
          html={html}
          register={register}
          onToggle={onToggle}
          checkLabel={checkLabel}
          fold={fold}
        />
      )
      nextRowCache.set(key, { unit: u, text, active, changed, html, fold, register, onToggle, checkLabel, element })
      return element
    }
    if (isList(unit)) {
      const ordered = unit.type === 'ordered'
      const items: ReactNode[] = []
      const first = unit.start
      while (index < units.length && isList(units[index]) && (units[index].type === 'ordered') === ordered
        && (units[index].start === first || !foldsAt.has(units[index].start))) {
        if (!effectiveHidden.has(units[index].start)) items.push(row(units[index]))
        index++
      }
      if (items.length === 0) continue
      rows.push(ordered
        ? <ol key={`ol:${lineIds[first]}`} className={listStyles.list} data-prose="text">{items}</ol>
        : <ul key={`ul:${lineIds[first]}`} className={listStyles.list} data-prose="text">{items}</ul>)
      continue
    }
    if (!effectiveHidden.has(unit.start)) rows.push(row(unit))
    index++
  }
  emitFolds(Number.POSITIVE_INFINITY)
  rowCache.current = nextRowCache
  slots.current = nextSlots

  return (
    /* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions --
       一份可编辑文档的容器:键盘 / 指针 / 输入法事件在这里汇给唯一的光标控制器,
       真正拿焦点、可输入的是里面那一格 contentEditable;容器本身没有「按一下」的语义可给 role */
    <div
      ref={containerRef}
      className={s.flow}
      data-density={density}
      role="group"
      aria-label={label}
      tabIndex={activeStart === null ? 0 : -1}
      onMouseDown={onMouseDown}
      onKeyDown={onKeyDown}
      onInput={() => controller.handleInput()}
      onCompositionStart={() => controller.handleCompositionStart()}
      onCompositionEnd={event => controller.handleCompositionEnd(event.data)}
      onCopy={event => {
        const text = controller.selectedText()
        if (text === null) return
        event.preventDefault()
        event.clipboardData.setData('text/plain', text)
      }}
      onCut={event => {
        const text = controller.selectedText()
        if (text === null) return
        event.preventDefault()
        event.clipboardData.setData('text/plain', text)
        controller.cutSelection()
      }}
    >
      {rows}
      <ButtonBase className={s.add} data-add="" onClick={() => controller.insertAfterLastTask()}>
        {addLabel}
      </ButtonBase>
    </div>
  )
}

const NEAREST_ROW_REACH = 24

function nearestRow(container: HTMLElement | null, y: number): HTMLElement | null {
  if (!container) return null
  let best: HTMLElement | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const row of container.querySelectorAll<HTMLElement>('[data-unit]')) {
    const box = row.getBoundingClientRect()
    const distance = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0
    if (distance < bestDistance) { bestDistance = distance; best = row }
  }
  return bestDistance <= NEAREST_ROW_REACH ? best : null
}
