import { gradientIndexOf } from '../../components/gradient'
import { looksLikeHost } from '../tools/web-family'

export function faviconUrl(domain: string): string | undefined {
  return looksLikeHost(domain) ? `https://${domain}/favicon.ico` : undefined
}

export function faviconLetter(domain: string): string {
  return ([...domain][0] ?? '?').toUpperCase()
}

export function faviconGradient(domain: string): number {
  return gradientIndexOf(domain)
}
