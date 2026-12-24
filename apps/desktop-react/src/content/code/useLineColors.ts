import { useEffect, useMemo, useReducer, useState } from 'react'
import type { ThemedToken } from 'shiki/types'
import { useAppliedColorMode } from '../../theme/use-applied-color-mode'
import { LinePainter, loadLineGrammar } from './line-painter'

const FIRST_PAINT_MS = 8
const SLICE_MS = 8
const REDRAW_MS = 120

export type LineColors = (index: number) => readonly ThemedToken[] | undefined

export function useLineColors(lines: readonly string[], lang: string | null): LineColors {
  const mode = useAppliedColorMode()
  const [painter, setPainter] = useState<LinePainter | null>(null)
  const [drawn, redraw] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    if (!lang) {
      setPainter(null)
      return
    }
    let alive = true
    void loadLineGrammar(lang, mode).then(
      (grammar) => alive && setPainter(grammar && new LinePainter(grammar)),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [lang, mode])

  useMemo(() => {
    painter?.update(lines)
    painter?.paintFor(FIRST_PAINT_MS)
  }, [painter, lines])

  useEffect(() => {
    if (!painter || painter.done) return
    let timer: ReturnType<typeof setTimeout>
    let drawnAt = performance.now()
    const work = () => {
      const done = painter.paintFor(SLICE_MS)
      if (done || performance.now() - drawnAt > REDRAW_MS) {
        drawnAt = performance.now()
        redraw()
      }
      if (!done) timer = setTimeout(work, 0)
    }
    timer = setTimeout(work, 0)
    return () => clearTimeout(timer)
  }, [painter, lines])

  return useMemo(() => {
    const drawnLines = drawn >= 0 ? lines : []
    return (index) => (index < drawnLines.length ? painter?.tokensAt(index) : undefined)
  }, [painter, lines, drawn])
}
