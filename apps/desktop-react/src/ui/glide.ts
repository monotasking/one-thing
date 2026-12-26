export const GLIDE_MS = 240

const running = new WeakMap<HTMLElement, { to: number; frame: number }>()

function easeOut(t: number): number {
  return 1 - (1 - t) ** 3
}

export function stopGlide(el: HTMLElement): void {
  const run = running.get(el)
  if (!run) return
  cancelAnimationFrame(run.frame)
  running.delete(el)
}

export function glideTo(el: HTMLElement, to: number): void {
  if (running.get(el)?.to === to) return
  stopGlide(el)
  const from = el.scrollLeft
  const run = { to, frame: 0 }
  let began: number | null = null
  const step = (now: number) => {
    began ??= now
    const t = Math.min(1, (now - began) / GLIDE_MS)
    el.scrollLeft = from + (to - from) * easeOut(t)
    if (t < 1) run.frame = requestAnimationFrame(step)
    else running.delete(el)
  }
  running.set(el, run)
  run.frame = requestAnimationFrame(step)
}
