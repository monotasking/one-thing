export type LivelyMood = 'look' | 'work' | 'call'
export type RestingMood = 'fail' | 'rest' | 'done'
export type BuddyMood = LivelyMood | RestingMood

export interface BuddyPose {
  ring: string
  eyes: readonly [number, number]
  eyeY: number
  eyeHeight: number
  lift: number
}

export const RESTING_EYES: Readonly<Record<RestingMood, string>> = {
  fail: 'M22.8 29.8l6.4 6.4M29.2 29.8l-6.4 6.4M34.8 29.8l6.4 6.4M41.2 29.8l-6.4 6.4',
  rest: 'M22.6 34.5h6.8M34.6 34.5h6.8',
  done: 'M22.6 34.6q3.4 -5 6.8 0M34.6 34.6q3.4 -5 6.8 0',
}

export const isResting = (mood: BuddyMood): mood is RestingMood => mood in RESTING_EYES

const CENTER_X = 32
const CENTER_Y = 33
const RING_POINTS = 64
const EYE_GAP = 6
const EYE_HEIGHT = 5.2
const LOOK_CYCLE_S = 4.2
const WORK_CYCLE_S = 2.6
const CALL_CYCLE_S = 2.8
const HOP_S = 0.36
const HOP_HEIGHT = 7

const smooth = (value: number): number => {
  const x = Math.min(1, Math.max(0, value))
  return x * x * (3 - 2 * x)
}

const blinkAt = (now: number, moment: number): number => Math.max(0, 1 - Math.abs(now - moment) / 0.1)

function ringPath(seconds: number, tilt: number): string {
  let path = ''
  for (let index = 0; index < RING_POINTS; index += 1) {
    const angle = (index / RING_POINTS) * 2 * Math.PI
    const radius =
      23.5 + 1.3 * Math.sin(2 * angle + 0.8 + seconds * 1.6) + 0.7 * Math.sin(3 * angle - seconds)
    const x = CENTER_X + radius * 1.04 * Math.cos(angle + tilt)
    const y = CENTER_Y + radius * 0.96 * Math.sin(angle + tilt)
    path += `${index === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`
  }
  return `${path}Z`
}

function hop(seconds: number): number {
  const beat = (seconds % CALL_CYCLE_S) / HOP_S
  return beat < 2 ? HOP_HEIGHT * Math.sin((beat % 1) * Math.PI) : 0
}

function gaze(seconds: number, mood: BuddyMood): { x: number; y: number; open: number } {
  if (mood === 'work') {
    return {
      x: 3.6 * Math.sin(seconds * 7),
      y: 4.6,
      open: 0.72 - 0.6 * blinkAt(seconds % WORK_CYCLE_S, 2),
    }
  }
  if (mood === 'call') {
    return { x: 0, y: -1, open: 1.25 - 1.1 * blinkAt(seconds % CALL_CYCLE_S, 1.9) }
  }
  const now = seconds % LOOK_CYCLE_S
  const aside = smooth((now - 1) / 0.25) - smooth((now - 2.4) / 0.25)
  return {
    x: 3.2 - 6.8 * aside,
    y: -2.6 + 2 * aside,
    open: 1 - 0.9 * blinkAt(now, 0.5) - 0.9 * blinkAt(now, 3.3),
  }
}

export function buddyPose(seconds: number, mood: BuddyMood): BuddyPose {
  const { x, y, open } = gaze(seconds, mood)
  return {
    ring: ringPath(seconds, 0.12 * Math.sin(seconds * 1.5)),
    eyes: [CENTER_X + x - EYE_GAP, CENTER_X + x + EYE_GAP],
    eyeY: CENTER_Y + y,
    eyeHeight: EYE_HEIGHT * open,
    lift: mood === 'call' ? hop(seconds) : 0,
  }
}

