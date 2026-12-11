import type { ImageRef } from '../../model/blocks'


const SIZED = /^\d+(?:x\d+)?$/i

export function imageRefAlt(ref: ImageRef, alt: string): string {
  if (ref.kind !== 'embed') return alt
  return SIZED.test(alt.trim()) ? '' : alt
}

export function imageRefMarkdown(ref: ImageRef, alt: string, title?: string): string {
  if (ref.kind === 'embed') return `![[${ref.target}${alt ? `|${alt}` : ''}]]`
  return title === undefined ? `![${alt}](${ref.url})` : `![${alt}](${ref.url} "${title}")`
}

export function imageRefAddress(ref: ImageRef): string {
  return ref.kind === 'embed' ? ref.target : ref.url
}

export function imageRefLabel(ref: ImageRef, alt: string): string {
  const text = imageRefAlt(ref, alt)
  if (text) return text
  const source = imageRefAddress(ref)
  const clean = source.split(/[?#]/)[0] ?? source
  return clean.slice(clean.lastIndexOf('/') + 1) || clean
}

export function imageRefName(ref: ImageRef): string {
  if (ref.kind !== 'embed') return ''
  const clean = ref.target.split(/[?#]/)[0] ?? ref.target
  return clean.slice(clean.lastIndexOf('/') + 1) || clean
}
