export interface Ref {
  readonly hash: string
  readonly bytes: number
  readonly mime?: string
}

export type Inline = string | { readonly ref: Ref }

export const INLINE_LIMIT_BYTES = 64 * 1024

export function isRef(value: unknown): value is Ref {
  return typeof value === 'object' && value !== null && typeof (value as Ref).hash === 'string' && typeof (value as Ref).bytes === 'number'
}

export function inlineText(value: Inline): string | null {
  return typeof value === 'string' ? value : null
}
