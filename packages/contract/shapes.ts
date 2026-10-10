/**
 * 线上统一形状。S0-1 先有 `Ref` 与 `Inline`;Card / Detail / Page 在 S0-4 定契约时加。
 * 只引自己。
 */

/** 大内容的引用:内容寻址的 blob。谁写引用谁持有那只 blob。 */
export interface Ref {
  readonly hash: string
  readonly bytes: number
  readonly mime?: string
}

/** 可能很大的文本字段:小的直接内联,超过 64KB 的只放引用,读者按 `ref` 去取。 */
export type Inline = string | { readonly ref: Ref }

export const INLINE_LIMIT_BYTES = 64 * 1024

export function isRef(value: unknown): value is Ref {
  return typeof value === 'object' && value !== null && typeof (value as Ref).hash === 'string' && typeof (value as Ref).bytes === 'number'
}

export function inlineText(value: Inline): string | null {
  return typeof value === 'string' ? value : null
}
