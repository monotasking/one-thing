import { useDeferredValue, useMemo } from 'react'
import { linesOf, withPlainBreaks } from '../code/code-text'
import { lineChanges } from '../code/line-diff'
import type { LineChange } from '../code/line-diff'

export interface ViewerChanges {
  readonly edits: readonly LineChange[]
  readonly lines: number
}

const linesIn = (text: string): string[] => linesOf(withPlainBreaks(text))

export function useViewerChanges(text: string | null, base: string | null): ViewerChanges | null {
  const now = useDeferredValue(text)
  return useMemo(() => {
    if (now === null || base === null) return null
    const lines = linesIn(now)
    return { edits: lineChanges(linesIn(base), lines), lines: lines.length }
  }, [now, base])
}

export function changeBeside(edits: readonly LineChange[], line: number, step: 1 | -1): number | null {
  const starts = edits.map((edit) => edit.newAt + 1)
  const next = step > 0 ? starts.find((start) => start > line) : starts.findLast((start) => start < line)
  return next ?? null
}
