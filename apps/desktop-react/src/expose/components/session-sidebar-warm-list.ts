import { useEffect, useRef, useState, type RefObject } from 'react'

const WARM_FRAMES = 4

function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 1000 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(run, 0)
  return () => clearTimeout(id)
}

function useFontGeneration(): number {
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    const fonts = document.fonts
    if (!fonts?.addEventListener) return
    const bump = () => setGeneration((value) => value + 1)
    fonts.addEventListener('loadingdone', bump)
    return () => fonts.removeEventListener('loadingdone', bump)
  }, [])
  return generation
}

export function useWarmHiddenList(listRef: RefObject<HTMLElement | null>, shown: boolean, orderKey: string): void {
  const fontGeneration = useFontGeneration()
  const contentKey = `${fontGeneration}\u0000${orderKey}`
  const laidOutKey = useRef<string | null>(null)
  useEffect(() => {
    if (shown) {
      laidOutKey.current = contentKey
      return
    }
    const list = listRef.current
    if (!list || laidOutKey.current === contentKey) return
    let frame = 0
    const holdFor = (framesLeft: number) => {
      frame = requestAnimationFrame(() => {
        if (framesLeft > 1) {
          holdFor(framesLeft - 1)
          return
        }
        list.removeAttribute('data-warming')
        laidOutKey.current = contentKey
      })
    }
    const cancelIdle = whenIdle(() => {
      list.setAttribute('data-warming', '')
      holdFor(WARM_FRAMES)
    })
    return () => {
      cancelIdle()
      cancelAnimationFrame(frame)
      list.removeAttribute('data-warming')
    }
  }, [listRef, shown, contentKey])
}
