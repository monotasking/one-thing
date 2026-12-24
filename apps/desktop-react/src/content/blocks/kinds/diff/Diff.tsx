import { useMemo } from 'react'
import type { BlockModel, DiffHunk } from '../../../model/blocks'
import { CodeLines, type CodeLine } from '../../../code/CodeLines'
import type { TextRange } from '../../../code/CodeText'
import { pairChangedWords } from '../../../code/word-diff'
import { useHighlight } from '../../../code/useHighlight'
import type { HighlightedLines } from '../../../code/highlight'
import { langOfPath } from '../../../../data/languages'
import s from './Diff.module.css'

type DiffModel = Extract<BlockModel, { kind: 'diff' }>

export function Diff({
  model,
  skip,
  wrap,
}: {
  model: DiffModel
  skip?: boolean
  wrap?: boolean
}) {
  const lang = model.file ? langOfPath(model.file) : null

  return (
    <div className={s.diff} data-wrap={wrap || undefined}>
      {model.hunks.map((hunk, index) => (
        <Hunk key={index} hunk={hunk} lang={lang} skip={skip} wrap={wrap} />
      ))}
    </div>
  )
}

function Hunk({
  hunk,
  lang,
  skip,
  wrap,
}: {
  hunk: DiffHunk
  lang: string | null
  skip?: boolean
  wrap?: boolean
}) {
  const sides = useMemo(() => ({ before: sideOf(hunk, 'add'), after: sideOf(hunk, 'del') }), [hunk])
  const before = useHighlight(sides.before, lang)
  const after = useHighlight(sides.after, lang)
  const lines = useMemo(() => hunkCodeLines(hunk, { before, after }), [hunk, before, after])

  return (
    <div className={s.hunk}>
      {hunk.header !== undefined && <div className={s.hunkHead}>{hunk.header}</div>}
      <CodeLines lines={lines} numbers="both" signs skip={skip} wrap={wrap} />
    </div>
  )
}

type OneSided = 'add' | 'del'

export interface HunkColors {
  readonly before?: HighlightedLines
  readonly after?: HighlightedLines
}

function sideOf(hunk: DiffHunk, without: OneSided): string {
  return hunk.lines.filter((entry) => entry.kind !== without).map((entry) => entry.text).join('\n')
}

function changedWords(lines: DiffHunk['lines']): ReadonlyMap<number, readonly TextRange[]> {
  const words = new Map<number, readonly TextRange[]>()
  for (let at = 0; at < lines.length;) {
    const removedFrom = at
    while (lines[at]?.kind === 'del') at += 1
    const addedFrom = at
    while (lines[at]?.kind === 'add') at += 1
    if (at === removedFrom) {
      at += 1
      continue
    }
    const textOf = (from: number, to: number) => lines.slice(from, to).map((entry) => entry.text)
    const paired = pairChangedWords(textOf(removedFrom, addedFrom), textOf(addedFrom, at))
    paired.before.forEach((ranges, index) => words.set(removedFrom + index, ranges))
    paired.after.forEach((ranges, index) => words.set(addedFrom + index, ranges))
  }
  return words
}

export function hunkCodeLines(hunk: DiffHunk, colors: HunkColors = {}): CodeLine[] {
  const words = changedWords(hunk.lines)
  const passed = { before: 0, after: 0 }
  const numberAt = (start: number | undefined, index: number) => (start === undefined ? undefined : start + index)
  return hunk.lines.map((entry, index) => {
    const inBefore = entry.kind !== 'add'
    const inAfter = entry.kind !== 'del'
    const tokens = inAfter ? colors.after?.[passed.after] : colors.before?.[passed.before]
    const oldNo = inBefore ? numberAt(hunk.oldStart, passed.before) : undefined
    const newNo = inAfter ? numberAt(hunk.newStart, passed.after) : undefined
    if (inBefore) passed.before += 1
    if (inAfter) passed.after += 1
    return {
      text: entry.text,
      ...(tokens ? { tokens } : {}),
      ...(oldNo === undefined ? {} : { oldNo }),
      ...(newNo === undefined ? {} : { newNo }),
      ...(entry.kind === 'ctx' ? {} : { mark: entry.kind, words: words.get(index) }),
    }
  })
}
