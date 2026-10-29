import { useReadingStore, readingAxes } from './store'
import { motionTier, type MotionTier, type ReadingAxes, type TYPOGRAPHY_DEFAULTS } from './types'

const TYPOGRAPHY_ATTRS = {
  fontSize: 'data-reading-fs',
  leading: 'data-reading-leading',
  flow: 'data-reading-flow',
  measure: 'data-reading-measure',
  bodyFont: 'data-reading-body-font',
  cjkFont: 'data-reading-cjk-font',
  headingFont: 'data-reading-heading-font',
  monoFont: 'data-reading-mono-font',
} as const satisfies Record<keyof typeof TYPOGRAPHY_DEFAULTS, string>
const ATTR_MOTION = 'data-motion-tier'

export function systemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface ReadingProbe {
  applied: boolean
  typography?: Readonly<Record<string, string>>
  motion?: MotionTier
}

declare global {
  interface Window {
    __reading?: ReadingProbe
  }
}

const probe: ReadingProbe = { applied: false }
if (typeof window !== 'undefined') window.__reading = probe

export function applyReadingAxes(axes: ReadingAxes, systemPrefersReduced: boolean): ReadingProbe {
  if (typeof document === 'undefined') return probe
  const tier = motionTier(axes, systemPrefersReduced)
  const root = document.documentElement
  const typography: Record<string, string> = {}
  for (const [axis, attr] of Object.entries(TYPOGRAPHY_ATTRS)) {
    const value = axes[axis as keyof typeof TYPOGRAPHY_ATTRS]
    root.setAttribute(attr, value)
    typography[attr] = value
  }
  root.setAttribute(ATTR_MOTION, tier)
  probe.applied = true
  probe.typography = typography
  probe.motion = tier
  return probe
}

let unsubscribe: (() => void) | undefined
let unwatchMedia: (() => void) | undefined

export function startReadingAxes(): ReadingProbe {
  const push = () => applyReadingAxes(readingAxes(useReadingStore.getState()), systemPrefersReducedMotion())
  let frame = 0
  const pushNextFrame = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      push()
    })
  }

  unsubscribe?.()
  const unsubscribeStore = useReadingStore.subscribe(pushNextFrame)
  unsubscribe = () => {
    unsubscribeStore()
    if (frame) cancelAnimationFrame(frame)
    frame = 0
  }

  unwatchMedia?.()
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => push()
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange)
      unwatchMedia = () => query.removeEventListener('change', onChange)
    } else if (typeof query.addListener === 'function') {
      query.addListener(onChange)
      unwatchMedia = () => query.removeListener(onChange)
    }
  }

  return push()
}

export function stopReadingAxesForTest(): void {
  unsubscribe?.()
  unsubscribe = undefined
  unwatchMedia?.()
  unwatchMedia = undefined
  probe.applied = false
  probe.typography = undefined
  probe.motion = undefined
  if (typeof document !== 'undefined') {
    for (const attr of [...Object.values(TYPOGRAPHY_ATTRS), ATTR_MOTION]) {
      document.documentElement.removeAttribute(attr)
    }
  }
}
