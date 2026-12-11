import { useEffect, useState } from 'react'
import { isKatexReady, loadKatex, renderTex, type MathRendered } from './katex'

export function useRenderedMath(
  tex: string,
  display: boolean,
  enabled = true,
): MathRendered | { status: 'pending' } {
  const [, bump] = useState(0)

  useEffect(() => {
    if (isKatexReady()) return
    let alive = true
    const settle = () => {
      if (alive) bump((n) => n + 1)
    }
    void loadKatex().then(settle, settle)
    return () => {
      alive = false
    }
  }, [])

  if (!enabled || !isKatexReady()) return { status: 'pending' }
  return renderTex(tex, display)
}
