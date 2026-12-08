import type { DockAlign } from '../stage/types'


export const REST_FACTOR = 1

export const GROWTH_BIAS: Record<DockAlign, number> = {
  start: 0,
  center: 0.5,
  end: 1,
}

export function bell(t: number): number {
  if (!(t < 1)) return 0
  return (1 + Math.cos(Math.PI * t)) / 2
}

export interface DockLensRest {
  centers: readonly number[]
  size: number
  max: number
  reach: number
  bias: number
}

export interface DockLensFrame {
  scale: number[]
  dx: number[]
  growth: number
}

export function dockLens(pointer: number, rest: DockLensRest): DockLensFrame {
  const scale = rest.centers.map(
    (c) => REST_FACTOR + (rest.max - REST_FACTOR) * bell(Math.abs(pointer - c) / rest.reach),
  )
  const grown = scale.map((s) => rest.size * (s - REST_FACTOR))
  const growth = grown.reduce((sum, g) => sum + g, 0)
  let before = 0
  const dx = grown.map((g) => {
    const at = before + g / 2 - growth * rest.bias
    before += g
    return at
  })
  return { scale, dx, growth }
}

export function dockPitch(centers: readonly number[], size: number): number {
  let pitch = Number.POSITIVE_INFINITY
  for (let i = 1; i < centers.length; i += 1) pitch = Math.min(pitch, centers[i] - centers[i - 1])
  return Number.isFinite(pitch) && pitch > 0 ? pitch : size
}
