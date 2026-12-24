import { memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactNode, Ref, RefObject } from 'react'
import { flushSync } from 'react-dom'
import { ChangeMap } from '../code/ChangeMap'
import { CodeText } from '../code/CodeText'
import type { TextRange } from '../code/CodeText'
import { digitsOf, widestColumns } from '../code/code-text'
import { useLineColors } from '../code/useLineColors'
import type { LineColors } from '../code/useLineColors'
import { pairChangedWords } from '../code/word-diff'
import { ButtonBase } from '../../ui/ButtonBase'
import { virtualRange } from '../../ui/virtual-range'
import { useT } from '../../i18n'
import type { Band, CompareLayout, CompareRow, CompareShape, TextRow } from './compare-layout'
import { contentHeight, joinPath, scrollToBand, shiftsAt } from './compare-scroll'
import type { CompareBox } from './compare-scroll'
import s from './CompareBody.module.css'

const FALLBACK_ROW = 22
const JOIN_MARGIN = 2
const JOIN_WIDTH = 36

export interface CompareBodyHandle {
  goTo(change: number): void
  goToLine(line: number): void
  scrollTo(top: number): void
  element(): HTMLElement | null
}

interface Code {
  readonly before: readonly string[]
  readonly after: readonly string[]
  readonly beforeColors: LineColors
  readonly afterColors: LineColors
  readonly words: (row: TextRow) => readonly TextRange[] | undefined
}

const NO_CHANGE = -1

const textOf = (code: Code, row: TextRow): string => (row.side === 'before' ? code.before[row.before ?? 0] : code.after[row.after ?? 0]) ?? ''

const tokensOf = (code: Code, row: TextRow) => (row.side === 'before' ? code.beforeColors(row.before ?? 0) : code.afterColors(row.after ?? 0))

function toneAttrs(row: TextRow, current: number) {
  return {
    'data-tone': row.tone ?? undefined,
    'data-change': row.change ?? undefined,
    'data-on': row.change !== null && row.change === current ? '' : undefined,
    'data-opens': row.opens ? '' : undefined,
    'data-closes': row.closes ? '' : undefined,
  }
}

interface RowsProps {
  readonly rows: readonly CompareRow[]
  readonly start: number
  readonly end: number
  readonly current: number
}

const TextRows = memo(function TextRows({ rows, start, end, current, code, onUnfold }: RowsProps & { code: Code; onUnfold: (id: number) => void }) {
  const t = useT()
  return rows.slice(start, end).map((row, offset) =>
    row.kind === 'fold' ? (
      <span key={start + offset} className={`${s.row} ${s.fold}`}>
        <ButtonBase className={s.unfold} data-compare-unfold={row.id} onClick={() => onUnfold(row.id)}>
          {t('compare.unfold', { count: row.count })}
          {row.inside && <span className={s.inside}>{row.inside}</span>}
        </ButtonBase>
      </span>
    ) : (
      <span key={start + offset} className={s.row} {...toneAttrs(row, current)} data-side={row.side} data-row-line={(row.after ?? row.before ?? 0) + 1}>
        <CodeText text={textOf(code, row)} tokens={tokensOf(code, row)} ranges={code.words(row)} />
      </span>
    ),
  )
})

const NumberRows = memo(function NumberRows({ rows, start, end, current, side }: RowsProps & { side: 'before' | 'after' }) {
  return rows.slice(start, end).map((row, offset) => {
    if (row.kind === 'fold') return <span key={start + offset} className={`${s.row} ${s.fold}`} />
    const line = row[side]
    return (
      <span key={start + offset} className={s.row} {...toneAttrs(row, current)}>
        {line === null ? '' : line + 1}
      </span>
    )
  })
})

function Cuts({ bands, side, current }: { bands: readonly Band[]; side: 'left' | 'right'; current: number }) {
  return bands.map((band, change) =>
    (side === 'left' ? band.leftCount : band.rightCount) === 0 ? (
      <i
        key={change}
        className={s.cut}
        data-tone={band.tone}
        data-change={change}
        data-on={change === current ? '' : undefined}
        style={{ '--compare-at': side === 'left' ? band.leftAt : band.rightAt } as CSSProperties}
      />
    ) : null,
  )
}

interface ColumnProps {
  readonly rows: readonly CompareRow[]
  readonly shift: number
  readonly box: CompareBox
  readonly children: (range: { start: number; end: number }) => ReactNode
  readonly cuts?: ReactNode
  readonly columns?: number
}

function Shifted({ rows, shift, box, children, cuts, columns }: ColumnProps) {
  const range = virtualRange(rows.length, box.row, -shift, box.view)
  return (
    <span className={s.lines} style={{ transform: `translateY(${shift}px)`, '--compare-from': range.start, '--code-columns': columns } as CSSProperties}>
      {children(range)}
      {cuts}
    </span>
  )
}

function Joins({ bands, changes, current, shifts, box, width }: { bands: readonly Band[]; changes: readonly Band[]; current: number; shifts: readonly [number, number]; box: CompareBox; width: number }) {
  const { row, view } = box
  const shape = (band: Band) => {
    const left = band.leftAt * row + shifts[0]
    const right = band.rightAt * row + shifts[1]
    const leftEnd = left + band.leftCount * row
    const rightEnd = right + band.rightCount * row
    if (Math.max(leftEnd, rightEnd) < -JOIN_MARGIN * row || Math.min(left, right) > view + JOIN_MARGIN * row) return null
    return joinPath(left, leftEnd, right, rightEnd, width)
  }
  return (
    <svg className={s.joins} aria-hidden="true">
      {bands.map((band, index) => {
        const path = band.fold ? shape(band) : null
        return path && <path key={`fold-${index}`} d={path} data-fold="" />
      })}
      {changes.map((band, change) => {
        const path = shape(band)
        return path && <path key={change} d={path} data-tone={band.tone} data-change={change} data-on={change === current ? '' : undefined} />
      })}
    </svg>
  )
}

function marksOf(layout: CompareLayout, shape: CompareShape) {
  if (shape === 'split') return layout.changes.map((band) => ({ at: band.top, count: band.height, tone: band.tone }))
  return layout.changes.flatMap((band) => [
    { at: band.top, count: band.leftCount, tone: 'del' as const },
    { at: band.top + band.leftCount, count: band.rightCount, tone: 'add' as const },
  ]).filter((mark) => mark.count > 0)
}

function changeUnder(target: EventTarget): number | null {
  const change = target instanceof Element ? target.closest('[data-change]')?.getAttribute('data-change') : null
  return change == null ? null : Number(change)
}

export interface CompareBodyProps {
  readonly before: readonly string[]
  readonly after: readonly string[]
  readonly lang: string | null
  readonly layout: CompareLayout
  readonly shape: CompareShape
  readonly side: 'before' | 'after'
  readonly markWords: boolean
  readonly current: number | null
  readonly onCurrent: (change: number) => void
  readonly onUnfold: (id: number) => void
  readonly onLineMenu: (event: MouseEvent<HTMLElement>) => void
  readonly onLeave: (top: number) => void
  readonly ref: Ref<CompareBodyHandle>
}

function useWordsOf(before: readonly string[], after: readonly string[], layout: CompareLayout, on: boolean): Code['words'] {
  return useMemo(() => {
    const pairs = new Map<number, ReturnType<typeof pairChangedWords>>()
    return (row) => {
      const edit = !on || row.change === null ? undefined : layout.edits[row.change]
      if (!edit || row.change === null || edit.oldCount === 0 || edit.newCount === 0) return undefined
      let pair = pairs.get(row.change)
      if (!pair) {
        pair = pairChangedWords(before.slice(edit.oldAt, edit.oldAt + edit.oldCount), after.slice(edit.newAt, edit.newAt + edit.newCount))
        pairs.set(row.change, pair)
      }
      return row.side === 'before' ? pair.before.get((row.before ?? 0) - edit.oldAt) : pair.after.get((row.after ?? 0) - edit.newAt)
    }
  }, [before, after, layout, on])
}

function useBox(scrollerRef: RefObject<HTMLElement | null>, rulerRef: RefObject<HTMLElement | null>, rows: number, split: boolean) {
  const measure = useCallback((): CompareBox => {
    const view = scrollerRef.current?.clientHeight ?? 0
    const row = rulerRef.current?.offsetHeight || FALLBACK_ROW
    return { view, row, content: contentHeight(rows, row, view, split) }
  }, [scrollerRef, rulerRef, rows, split])
  const [box, setBox] = useState<CompareBox>({ view: 0, row: FALLBACK_ROW, content: rows * FALLBACK_ROW })
  useLayoutEffect(() => {
    const update = () => {
      const next = measure()
      setBox((now) => (now.view === next.view && now.row === next.row && now.content === next.content ? now : next))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    if (scrollerRef.current) observer.observe(scrollerRef.current)
    if (rulerRef.current) observer.observe(rulerRef.current)
    return () => observer.disconnect()
  }, [measure, scrollerRef, rulerRef])
  return { box, measure }
}

export function CompareBody({ before, after, lang, layout, shape, side, markWords, current, onCurrent, onUnfold, onLineMenu, onLeave, ref }: CompareBodyProps) {
  const t = useT()
  const split = shape === 'split'
  const scrollerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const rulerRef = useRef<HTMLSpanElement>(null)
  const joinRef = useRef<HTMLDivElement>(null)
  const { box, measure } = useBox(scrollerRef, rulerRef, layout.height, split)
  const [scroll, setScroll] = useState(0)

  const beforeColors = useLineColors(before, lang)
  const afterColors = useLineColors(after, lang)
  const words = useWordsOf(before, after, layout, markWords)
  const code = useMemo<Code>(() => ({ before, after, beforeColors, afterColors, words }), [before, after, beforeColors, afterColors, words])
  const columns = useMemo(() => ({ before: widestColumns(before), after: widestColumns(after) }), [before, after])

  const scrollTo = useCallback((top: number) => {
    const scroller = scrollerRef.current
    if (!scroller) return
    if (trackRef.current) trackRef.current.style.height = `${measure().content}px`
    scroller.scrollTop = Math.max(0, top)
    setScroll(scroller.scrollTop)
  }, [measure])

  useImperativeHandle(ref, () => ({
    goTo: (change) => {
      const band = layout.changes[change]
      if (band) scrollTo(scrollToBand(band, measure(), split))
    },
    goToLine: (line) => scrollTo((line - 1) * measure().row - measure().view / 3),
    scrollTo,
    element: () => scrollerRef.current,
  }), [layout, measure, scrollTo, split])

  const leave = useRef(onLeave)
  useLayoutEffect(() => {
    leave.current = onLeave
  })
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    return () => {
      if (scroller) leave.current(scroller.scrollTop)
    }
  }, [])

  const mark = current ?? NO_CHANGE
  const shifts = split ? shiftsAt(layout.bands, scroll, box) : ([-scroll, -scroll] as const)
  const sideRows = { before: layout.left, after: layout.right }

  const syncSideways = (event: { currentTarget: HTMLElement }) => {
    const { scrollLeft } = event.currentTarget
    for (const pane of scrollerRef.current?.querySelectorAll<HTMLElement>('[data-compare-pane]') ?? []) {
      if (pane !== event.currentTarget && pane.scrollLeft !== scrollLeft) pane.scrollLeft = scrollLeft
    }
  }

  const pane = (rows: readonly CompareRow[], shift: number, wide: number, label: string, cuts?: ReactNode) => (
    <pre className={s.pane} data-compare-pane="" aria-label={label} onScroll={syncSideways}>
      <Shifted rows={rows} shift={shift} box={box} cuts={cuts} columns={wide}>
        {({ start, end }) => <TextRows rows={rows} start={start} end={end} current={mark} code={code} onUnfold={onUnfold} />}
      </Shifted>
    </pre>
  )
  const numbers = (rows: readonly CompareRow[], shift: number, numberSide: 'before' | 'after', cuts?: ReactNode) => (
    <pre className={s.numbers} aria-hidden="true">
      <Shifted rows={rows} shift={shift} box={box} cuts={cuts}>
        {({ start, end }) => <NumberRows rows={rows} start={start} end={end} current={mark} side={numberSide} />}
      </Shifted>
    </pre>
  )
  const half = (which: 'before' | 'after') => {
    const left = which === 'before'
    const shift = shifts[left ? 0 : 1]
    const cuts = <Cuts bands={layout.changes} side={left ? 'left' : 'right'} current={mark} />
    return {
      code: pane(sideRows[which], shift, columns[which], t(left ? 'compare.beforeSide' : 'compare.afterSide'), cuts),
      numbers: numbers(sideRows[which], shift, which, cuts),
    }
  }

  const beforeHalf = split ? half('before') : null
  const afterHalf = split ? half('after') : null

  return (
    <div className={s.body} style={{ '--code-digits': digitsOf(Math.max(before.length, after.length)) } as CSSProperties}>
      <div
        ref={scrollerRef}
        className={s.scroller}
        role="region"
        aria-label={t('compare.label')}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        data-testid="compare-scroll"
        onScroll={(event) => {
          const { scrollTop } = event.currentTarget
          if (event.target === event.currentTarget) flushSync(() => setScroll(scrollTop))
        }}
      >
        <span ref={rulerRef} className={s.ruler} aria-hidden="true" />
        <div ref={trackRef} style={{ height: box.content }}>
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div
            className={s.window}
            data-shape={shape}
            style={{ height: box.view }}
            onClick={(event) => {
              const change = changeUnder(event.target)
              if (change !== null && !window.getSelection()?.toString()) onCurrent(change)
            }}
            onContextMenu={onLineMenu}
          >
            {split ? (
              <>
                {beforeHalf?.code}
                {beforeHalf?.numbers}
                <div ref={joinRef} className={s.joinColumn}>
                  <Joins bands={layout.bands} changes={layout.changes} current={mark} shifts={shifts} box={box} width={joinRef.current?.clientWidth || JOIN_WIDTH} />
                </div>
                {afterHalf?.numbers}
                {afterHalf?.code}
              </>
            ) : (
              <>
                {shape === 'merged' && numbers(layout.merged, shifts[0], 'before')}
                {numbers(layout.merged, shifts[0], shape === 'merged' ? 'after' : side)}
                {pane(layout.merged, shifts[0], Math.max(columns.before, columns.after), t('compare.mergedSide'))}
              </>
            )}
          </div>
        </div>
      </div>
      <ChangeMap
        marks={marksOf(layout, shape)}
        rows={box.content / box.row}
        seen={box.content > box.view ? { from: scroll / box.content, size: box.view / box.content } : null}
        onPoint={(ratio) => scrollTo(ratio * box.content - box.view / 2)}
      />
    </div>
  )
}
