import { useMemo } from 'react'
import type { BlockModel, DiffHunk } from '../../../model/blocks'
import { CodeLines, type CodeLine } from '../../../code/CodeLines'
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
  const source = useMemo(() => hunk.lines.map((entry) => entry.text).join('\n'), [hunk])
  const highlighted = useHighlight(source, lang)
  const lines = useMemo(() => hunkCodeLines(hunk, highlighted), [hunk, highlighted])

  return (
    <div className={s.hunk}>
      {hunk.header !== undefined && <div className={s.hunkHead}>{hunk.header}</div>}
      <CodeLines lines={lines} numbers="both" signs skip={skip} wrap={wrap} />
    </div>
  )
}

export function hunkCodeLines(hunk: DiffHunk, highlighted?: HighlightedLines): CodeLine[] {
  let oldNo = hunk.oldStart
  let newNo = hunk.newStart
  return hunk.lines.map((entry, index) => {
    const line: CodeLine = {
      text: entry.text,
      ...(highlighted?.[index] ? { tokens: highlighted[index] } : {}),
      ...(entry.kind !== 'add' && oldNo !== undefined ? { oldNo } : {}),
      ...(entry.kind !== 'del' && newNo !== undefined ? { newNo } : {}),
      ...(entry.kind === 'ctx' ? {} : { mark: entry.kind }),
    }
    if (entry.kind !== 'add' && oldNo !== undefined) oldNo += 1
    if (entry.kind !== 'del' && newNo !== undefined) newNo += 1
    return line
  })
}
