import { useReadingStore, readingAxes } from './store'
import { motionTier, readingVars, type MotionTier, type ReadingAxes } from './types'

const FONT_ATTRS = {
  bodyFont: 'data-reading-body-font',
  cjkFont: 'data-reading-cjk-font',
  headingFont: 'data-reading-heading-font',
  monoFont: 'data-reading-mono-font',
} as const
const ATTR_MOTION = 'data-motion-tier'
const METRICS_STYLE_ID = 'onething-reading-vars'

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

function writeMetricsStyle(vars: Readonly<Record<string, string>>): void {
  const declarations = Object.entries(vars).map(([name, value]) => `${name}: ${value};`).join(' ')
  const text = `:root:root { ${declarations} }`
  let style = document.getElementById(METRICS_STYLE_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = METRICS_STYLE_ID
    document.head.appendChild(style)
  }
  if (style.textContent !== text) style.textContent = text
}

export function applyReadingAxes(axes: ReadingAxes, systemPrefersReduced: boolean): ReadingProbe {
  if (typeof document === 'undefined') return probe
  const tier = motionTier(axes, systemPrefersReduced)
  const root = document.documentElement
  const vars = readingVars(axes)
  writeMetricsStyle(vars)
  const typography: Record<string, string> = { ...vars }
  for (const [axis, attr] of Object.entries(FONT_ATTRS)) {
    const value = axes[axis as keyof typeof FONT_ATTRS]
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
    for (const attr of [...Object.values(FONT_ATTRS), ATTR_MOTION]) {
      document.documentElement.removeAttribute(attr)
    }
    document.getElementById(METRICS_STYLE_ID)?.remove()
  }
}
