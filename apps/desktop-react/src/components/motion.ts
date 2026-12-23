import type { MotionTier } from '../reading/types'

export const DUR_MS = 120
export const EXIT_MS = 120
export const RELEASE_MS = 160
export const FLASH_MS = 240
export const LINE_CHANGED_MS = 1400
export const TOOLTIP_DELAY_MS = 700
export const ICON_TOOLTIP_DELAY_MS = 1200
export const TOOLTIP_WARM_MS = 300
export const DOCK_HIDE_DELAY_MS = 300
export const DOCK_WAKE_DWELL_MS = 180
export const SKELETON_DELAY_MS = 150
export const ESC_STOP_WINDOW_MS = 2000

export const COPY_FEEDBACK_MS = 1500

export const PLAN_JUST_DONE_MS = 1400

export const SCROLL_ANCHOR_SETTLE_MS = 120

export const SCROLLBAR_IDLE_MS = 800

export const DOCK_LENS_MS = 140

export const NEIGHBOR_MS = 120
export const SETTLE_MS = 150
export const LAND_MS = 180

export const TOC_FLASH_MS = 1200
export const TOAST_LIFE_MS: Record<'success' | 'info' | 'warn', number> = {
  success: 3000,
  info: 4000,
  warn: 8000,
}
export const ATT_GRACE_MS = 200


export const EXIT_MS_BY_TIER: Record<MotionTier, number> = {
  standard: EXIT_MS,
  calm: 60,
  none: 0,
}

export function currentMotionTier(): MotionTier {
  if (typeof document === 'undefined') return 'standard'
  const value = document.documentElement.getAttribute('data-motion-tier')
  return value === 'calm' || value === 'none' ? value : 'standard'
}

export const STREAMING_TEXT_MS_BY_TIER: Record<MotionTier, number> = {
  standard: 500,
  calm: 250,
  none: 0,
}

export function streamingTextMs(): number {
  return STREAMING_TEXT_MS_BY_TIER[currentMotionTier()]
}

export function exitMs(): number {
  return EXIT_MS_BY_TIER[currentMotionTier()]
}

export const STALL_SOFT_MS = 5_000
export const STALL_HARD_MS = 30_000

export const MIN_BUSY_MS = 250

export const CARD_FLIP_MS = 180

export const REQUEST_SWAP_GUARD_MS = 500

export const SESSION_PREFETCH_HOVER_MS = 180

export const DRAWER_MS = 80

export const EXPAND_HOLD_MS = 220

export const SEND_LAND_MS = 180
export const SEND_LAND_MAX_MS = 320

export function sendLandMs(distancePx: number): number {
  const extra = Math.max(0, distancePx - 240) * 0.35
  return Math.round(Math.min(SEND_LAND_MAX_MS, SEND_LAND_MS + extra))
}

export const FOLLOW_RETURN_MS_BY_TIER: Record<MotionTier, number> = {
  standard: 320,
  calm: 160,
  none: 0,
}

export function followReturnMs(): number {
  return FOLLOW_RETURN_MS_BY_TIER[currentMotionTier()]
}

export const FOLLOW_RETURN_OFFER_MS = 5000

export const MUSIC_SPIN_UP_MS = 900
export const MUSIC_SPIN_DOWN_MS = 1600


export const MUSIC_LOGIN_POLL_MS = 2_500


export const PREVIEW_DELAY_MS = 3000
export const PREVIEW_LEAVE_GRACE_MS = 180
export const PREVIEW_REOPEN_QUIET_MS = 500
