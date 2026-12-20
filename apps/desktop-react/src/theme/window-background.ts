import { setWindowBackgroundViaHost } from '../platform/host'
import { onThemeApplied } from './theme-source'

const toHex = (channels: number[]): string =>
  `#${channels.map(channel => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`

export function opaqueHexOf(computedColor: string): string | undefined {
  const match = /^(rgba?|color)\((srgb )?([^)]+)\)$/.exec(computedColor.trim())
  if (!match || (match[1] === 'color') !== Boolean(match[2])) return undefined
  const numbers = match[3]!.split(/[\s,/]+/).filter(Boolean).map(Number)
  const [red, green, blue, alpha = 1] = numbers
  if (numbers.length < 3 || numbers.some(Number.isNaN) || alpha !== 1) return undefined
  const scale = match[1] === 'color' ? 255 : 1
  return toHex([red! * scale, green! * scale, blue! * scale])
}

function matchWindowToPage(): void {
  const color = opaqueHexOf(getComputedStyle(document.body).backgroundColor)
  if (color) void setWindowBackgroundViaHost(color)
}

export function startWindowBackground(): () => void {
  matchWindowToPage()
  return onThemeApplied(matchWindowToPage)
}
