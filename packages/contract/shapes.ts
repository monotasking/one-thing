import { z } from 'zod'

export interface Ref {
  readonly hash: string
  readonly bytes: number
  readonly mime?: string
}

export type Inline = string | { readonly ref: Ref }

export interface Attachment {
  readonly path: string
  readonly name: string
  readonly mime: string
  readonly bytes: number
  readonly sha256: string
}

export const INLINE_LIMIT_BYTES = 64 * 1024

export function isRef(value: unknown): value is Ref {
  return typeof value === 'object' && value !== null && typeof (value as Ref).hash === 'string' && typeof (value as Ref).bytes === 'number'
}

export function inlineText(value: Inline): string | null {
  return typeof value === 'string' ? value : null
}

export interface Page<T> {
  readonly items: readonly T[]
  readonly nextCursor: string | null
}

export const PAGE_DEFAULT_LIMIT = 50
export const PAGE_MAX_LIMIT = 200

export function clampPageLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit) || limit <= 0) return PAGE_DEFAULT_LIMIT
  return Math.min(Math.floor(limit), PAGE_MAX_LIMIT)
}

export const textRangeSchema = z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() })

export type TextRange = z.infer<typeof textRangeSchema>

export const PICK_TIERS = ['char', 'reading', 'initial'] as const

export const pickTierSchema = z.enum(PICK_TIERS)

export type PickTier = z.infer<typeof pickTierSchema>

export const pickMatchSchema = z.object({ tier: pickTierSchema, ranges: z.array(textRangeSchema) })

export type PickMatch = z.infer<typeof pickMatchSchema>
