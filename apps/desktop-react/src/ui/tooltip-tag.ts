export type TagSide = 'top' | 'bottom' | 'left' | 'right'

export interface TagBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface TagPoint {
  x: number
  y: number
}

export interface TagRequest {
  anchor: TagBox
  bounds: TagBox
  width: number
  height: number
  prefer?: TagSide
  landing?: { side: TagSide; box: TagBox }
}

export interface TagPlacement {
  side: TagSide
  mirrored: boolean
  left: number
  top: number
  knot: TagPoint
  sag: TagPoint
  hole: TagPoint
}

export const TAG_STRING_LENGTH = 18
export const TAG_STRING_CLEARANCE = 4
export const TAG_HOLE_INSET = 10
export const TAG_RADIUS = 4
const CHAMFER = 9
const MAX_SAG = 8
const MAX_LANDING_RUN: Record<TagSide, number> = { top: 110, bottom: 110, left: 48, right: 48 }
const OPPOSITE: Record<TagSide, TagSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

const isSideways = (side: TagSide) => side === 'left' || side === 'right'
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

function runToLanding(side: TagSide, anchor: TagBox, landing: TagBox): number {
  if (side === 'right') return landing.right - anchor.right
  if (side === 'left') return anchor.left - landing.left
  if (side === 'bottom') return landing.bottom - anchor.bottom
  return anchor.top - landing.top
}

interface Candidate {
  side: TagSide
  run: number
}

function candidatesOf({ anchor, landing, prefer = 'bottom' }: TagRequest): Candidate[] {
  const bare = TAG_STRING_LENGTH + TAG_STRING_CLEARANCE
  const nearby = (sides: TagSide[]) => sides.map((side) => ({ side, run: bare }))
  if (!landing) return nearby([prefer, OPPOSITE[prefer], 'right', 'left', 'bottom', 'top'])

  const outside = (isSideways(landing.side) ? [landing.side, OPPOSITE[landing.side]] : [landing.side])
    .map((side) => ({ side, distance: runToLanding(side, anchor, landing.box) }))
    .filter(({ side, distance }) => distance <= MAX_LANDING_RUN[side])
    .map(({ side, distance }) => ({ side, run: Math.max(bare, distance + TAG_STRING_LENGTH) }))
  return [...outside, ...nearby(landing.side === 'top' ? ['right', 'left', 'bottom', 'top'] : ['bottom', 'top', 'right', 'left'])]
}

function fits({ side, run }: Candidate, { anchor, bounds, width, height }: TagRequest): boolean {
  if (side === 'right') return anchor.right + run + width <= bounds.right
  if (side === 'left') return anchor.left - run - width >= bounds.left
  if (side === 'bottom') return anchor.bottom + run + height <= bounds.bottom
  return anchor.top - run - height >= bounds.top
}

export function placeTag(request: TagRequest): TagPlacement {
  const { anchor, bounds, width, height } = request
  const candidates = candidatesOf(request)
  const { side, run } = candidates.find((candidate) => fits(candidate, request)) ?? candidates[0]
  const centerX = (anchor.left + anchor.right) / 2
  const centerY = (anchor.top + anchor.bottom) / 2
  const sideways = isSideways(side)
  const mirrored = side === 'left' || (!sideways && centerX - TAG_HOLE_INSET + width > bounds.right)
  const holeX = mirrored ? width - TAG_HOLE_INSET : TAG_HOLE_INSET

  const idealLeft = {
    right: anchor.right + run,
    left: anchor.left - run - width,
    top: centerX - holeX,
    bottom: centerX - holeX,
  }[side]
  const idealTop = {
    right: centerY - height / 2,
    left: centerY - height / 2,
    top: anchor.top - run - height,
    bottom: anchor.bottom + run,
  }[side]
  const left = clamp(idealLeft, bounds.left, Math.max(bounds.left, bounds.right - width))
  const top = clamp(idealTop, bounds.top, Math.max(bounds.top, bounds.bottom - height))

  const knot = {
    x: (side === 'right' ? anchor.right : side === 'left' ? anchor.left : centerX) - left,
    y: (side === 'bottom' ? anchor.bottom : side === 'top' ? anchor.top : centerY) - top,
  }
  const hole = { x: holeX, y: height / 2 }
  const slack = Math.min(MAX_SAG, run * 0.4)
  const sag = {
    x: (knot.x + hole.x) / 2 - (sideways ? 0 : slack),
    y: (knot.y + hole.y) / 2 + (sideways ? slack : 0),
  }
  return { side, mirrored, left, top, knot, sag, hole }
}

const round = (value: number) => Math.round(value * 100) / 100
const pair = (point: TagPoint) => `${round(point.x)} ${round(point.y)}`

export function stringPath({ knot, sag, hole }: TagPlacement): string {
  return `M${pair(knot)}Q${pair(sag)} ${pair(hole)}`
}

export function stringPoints({ knot, sag, hole }: TagPlacement, step = 4): TagPoint[] {
  const count = Math.max(2, Math.ceil(Math.hypot(hole.x - knot.x, hole.y - knot.y) / step))
  return Array.from({ length: count + 1 }, (_, index) => {
    const t = index / count
    const a = (1 - t) * (1 - t)
    const b = 2 * t * (1 - t)
    const c = t * t
    return { x: a * knot.x + b * sag.x + c * hole.x, y: a * knot.y + b * sag.y + c * hole.y }
  })
}

export function tagOutline(width: number, height: number, mirrored: boolean): string {
  const cut = Math.min(CHAMFER, height / 3)
  const corners: TagPoint[] = [
    { x: cut, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: cut, y: height },
    { x: 0, y: height - cut },
    { x: 0, y: cut },
  ].map((corner) => (mirrored ? { x: width - corner.x, y: corner.y } : corner))

  const towards = (from: TagPoint, to: TagPoint): TagPoint => {
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    if (length === 0) return from
    const reach = Math.min(TAG_RADIUS, length / 2) / length
    return { x: from.x + (to.x - from.x) * reach, y: from.y + (to.y - from.y) * reach }
  }
  const segments = corners.map((corner, index) => {
    const before = corners[(index + corners.length - 1) % corners.length]
    const after = corners[(index + 1) % corners.length]
    return `${index === 0 ? 'M' : 'L'}${pair(towards(corner, before))}Q${pair(corner)} ${pair(towards(corner, after))}`
  })
  return `${segments.join('')}Z`
}
