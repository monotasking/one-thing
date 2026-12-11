import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { FrameCoalescer } from '../../ui/frame-coalescer'


export const MUSIC_WIDE_AT = 900

export const MUSIC_DRAWER_SIDE_AT = 560

export interface MusicPanelForm {
  wide: boolean
  drawer: 'side' | 'sheet'
}

export function formOfWidth(width: number): MusicPanelForm {
  return {
    wide: width >= MUSIC_WIDE_AT,
    drawer: width >= MUSIC_DRAWER_SIDE_AT ? 'side' : 'sheet',
  }
}

const NARROW: MusicPanelForm = { wide: false, drawer: 'sheet' }

export function useMusicPanelForm(ref: { current: HTMLElement | null }): MusicPanelForm {
  const [form, setForm] = useState<MusicPanelForm>(NARROW)

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const next = formOfWidth(el.clientWidth)
    setForm((prev) => (prev.wide === next.wide && prev.drawer === next.drawer ? prev : next))
  }, [ref])

  useLayoutEffect(() => {
    measure()
  }, [measure])

  useEffect(() => {
    const el = ref.current
    if (typeof ResizeObserver !== 'function' || !el) return
    const frame = new FrameCoalescer(measure)
    const ro = new ResizeObserver(() => frame.schedule())
    ro.observe(el)
    return () => {
      ro.disconnect()
      frame.cancel()
    }
  }, [measure, ref])

  return form
}
