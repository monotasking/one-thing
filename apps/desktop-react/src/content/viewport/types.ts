
export type GeometryCause =
  | 'tail-growth'
  | 'user-toggle'
  | 'late-insert'
  | 'settle'
  | 'send-landing'
  | 'restore'
  | 'jump'

export type GeometryZone = 'above' | 'inside' | 'below'

export interface GeometryChange {
  readonly sourceId: string
  readonly cause: GeometryCause
  readonly deltaH?: number
  readonly durationMs?: number
  readonly rect?: { readonly top: number; readonly bottom: number }
}

export type GeometryVerdict =
  | { readonly kind: 'ignore'; readonly why: string }
  | { readonly kind: 'follow' }
  | { readonly kind: 'pin'; readonly anchor: 'reported' | 'first-visible'; readonly holdMs: number }
  | { readonly kind: 'compensate'; readonly deltaH: number }
  | { readonly kind: 'absorb'; readonly deltaH: number }
  | { readonly kind: 'violation'; readonly why: string }
