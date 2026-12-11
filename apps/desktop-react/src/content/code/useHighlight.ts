import { useEffect, useState } from 'react'
import { useAppliedColorMode } from '../../theme/use-applied-color-mode'
import { highlight, loadHighlighter, type HighlightedLines } from './highlight'

export function useHighlight(source: string, lang: string | null): HighlightedLines | undefined {
  const [ready, setReady] = useState(false)
  const mode = useAppliedColorMode()

  useEffect(() => {
    if (!lang) return
    let alive = true
    void loadHighlighter().then(() => {
      if (alive) setReady(true)
    })
    return () => {
      alive = false
    }
  }, [lang])

  return ready ? highlight(source, lang, mode) : undefined
}
