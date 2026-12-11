import type { MusicProgrammeEntryDTO, MusicRadioSpinDTO } from '@shared/ipc/music'

export const SIDE_CAP = 5
export const UNKNOWN_TRACK_S = 210
export const R_IN = 0.93
export const R_OUT = 0.52


export interface DeckGeometry {
  width: number
  height: number
  R: number
  D: number
  rx: number
  ry: number
  ox: number
  oy: number
  px: number
  py: number
  L: number
  lyricsLeft: number
  lyricsRight: number
  anchorY: number
  petX: number
  petBottom: number
  petScale: number
}

const PAD = 16
const MAX_D = 520
const WIDE_LYRICS_W = 460

export function deckGeometry(width: number, height: number, wide: boolean): DeckGeometry {
  const D = Math.max(0, Math.round(Math.min(height - 2 * PAD, width * (wide ? 0.36 : 0.47), MAX_D)))
  const R = D / 2
  const ry = Math.round((height - D) / 2)
  const rx = wide ? Math.max(PAD, Math.round((width - (2.34 * R + WIDE_LYRICS_W)) / 2)) : PAD + Math.round(R * 0.05)
  const ox = rx + R
  const oy = ry + R
  const lyricsLeft = Math.round(ox + 1.34 * R)
  const petScale = wide ? 0.97 : 0.7
  return {
    width,
    height,
    R,
    D,
    rx,
    ry,
    ox,
    oy,
    px: ox + 1.05 * R,
    py: oy - 0.95 * R,
    L: 1.3 * R,
    lyricsLeft,
    lyricsRight: wide ? Math.max(0, width - lyricsLeft - WIDE_LYRICS_W) : 0,
    anchorY: Math.round(oy + 0.27 * R),
    petX: Math.max(4, rx - 36 * petScale) + 60 * petScale,
    petBottom: Math.max(0, height - (ry + D) - PAD),
    petScale,
  }
}

export function needleAt(g: DeckGeometry, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180
  return { x: g.px - g.L * Math.sin(a), y: g.py + g.L * Math.cos(a) }
}

export function needleRadius(g: DeckGeometry, deg: number): number {
  const n = needleAt(g, deg)
  return g.R > 0 ? Math.hypot(n.x - g.ox, n.y - g.oy) / g.R : 0
}

export function angleForRadius(g: DeckGeometry, r: number): number {
  let lo = 0
  let hi = 40
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (needleRadius(g, mid) > r) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export function angleForSide(g: DeckGeometry, p: number): number {
  return angleForRadius(g, R_IN - (R_IN - R_OUT) * clamp01(p))
}

export function sideAtAngle(g: DeckGeometry, deg: number): number {
  return clamp01((R_IN - needleRadius(g, deg)) / (R_IN - R_OUT))
}

export function angleAtPoint(g: DeckGeometry, x: number, y: number): number {
  return (Math.atan2(-(x - g.px), y - g.py) * 180) / Math.PI
}

export function svgRadiusAt(p: number): number {
  return (R_IN - (R_IN - R_OUT) * clamp01(p)) * 100
}


export interface SideBand {
  title: string
  seconds: number
  start: number
  kind: 'played' | 'current' | 'ahead'
  encryptedId?: string
  talk: boolean
}

export interface RecordSide {
  letter: 'A' | 'B'
  bands: SideBand[]
  current: number
  total: number
  overflow: number
}

export function recordSideOf(input: {
  nowTitle: string | undefined
  nowDuration: number | undefined
  recent: readonly MusicRadioSpinDTO[] | undefined
  entries: readonly MusicProgrammeEntryDTO[] | undefined
}): RecordSide | null {
  const { nowTitle, nowDuration } = input
  if (!nowTitle) return null
  const recent = input.recent ?? []
  const counted = recent[0]?.title === nowTitle ? recent.length : 0
  const pos = counted > 0 ? (counted - 1) % SIDE_CAP : 0
  const sideIndex = counted > 0 ? Math.floor((counted - 1) / SIDE_CAP) : 0
  const played = recent.slice(1, 1 + pos).reverse()
  const room = SIDE_CAP - pos - 1
  const entries = input.entries ?? []
  const ahead = entries.slice(0, room)

  const bands: SideBand[] = []
  let start = 0
  const push = (band: Omit<SideBand, 'start'>) => {
    bands.push({ ...band, start })
    start += band.seconds
  }
  for (const spin of played) push({ title: spin.title, seconds: spin.durationS ?? UNKNOWN_TRACK_S, kind: 'played', talk: false })
  push({
    title: nowTitle,
    seconds: nowDuration !== undefined && nowDuration > 0 ? nowDuration : UNKNOWN_TRACK_S,
    kind: 'current',
    talk: false,
  })
  for (const entry of ahead) {
    push({
      title: entry.title,
      seconds: entry.durationS ?? UNKNOWN_TRACK_S,
      kind: 'ahead',
      encryptedId: entry.encryptedId,
      talk: Boolean(entry.say),
    })
  }
  return {
    letter: sideIndex % 2 === 0 ? 'A' : 'B',
    bands,
    current: played.length,
    total: start,
    overflow: Math.max(0, entries.length - ahead.length),
  }
}

export function sideProgress(side: RecordSide, position: number | undefined): number {
  const band = side.bands[side.current]
  if (!band || side.total <= 0) return 0
  const into = Math.min(band.seconds, Math.max(0, position ?? 0))
  return (band.start + into) / side.total
}

export function bandAt(side: RecordSide, p: number): { index: number; seconds: number } {
  const at = clamp01(p) * side.total
  let index = side.current
  for (let i = side.current; i < side.bands.length; i++) if (side.bands[i].start <= at) index = i
  const band = side.bands[index]
  return { index, seconds: Math.min(band.seconds - 1, Math.max(0, at - band.start)) }
}


export interface LabelColors {
  ink: string
  paper: string
}

export function labelColorsFor(title: string): LabelColors {
  let h = 0x811c9dc5
  for (const ch of title) {
    h ^= ch.codePointAt(0) ?? 0
    h = Math.imul(h, 0x01000193) >>> 0
  }
  const hueInk = h % 360
  const huePaper = (hueInk + 25 + ((h >>> 9) % 110)) % 360
  return { ink: `hsl(${hueInk} 26% 30%)`, paper: `hsl(${huePaper} 44% 84%)` }
}
