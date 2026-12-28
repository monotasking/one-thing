import type { ComponentType } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { StatusDotTone } from '../ui/StatusDot'

export interface ComposerStrip {
  readonly id: string
  readonly order: number
  useBar(sessionId: string): StripBarModel | null
  readonly Drawer: ComponentType<{ sessionId: string }>
  readonly requires?: string
}

export type StripIndicator =
  | { readonly kind: 'spinner' }
  | { readonly kind: 'done' }
  | { readonly kind: 'progress'; readonly value: number }
  | { readonly kind: 'notice'; readonly severity: 'info' | 'warning' | 'error' }
  | { readonly kind: 'dot'; readonly tone: StatusDotTone }
  | { readonly kind: 'icon'; readonly icon: LucideIcon; readonly live: boolean }

export interface StripBarModel {
  readonly indicator: StripIndicator
  readonly text: string
  readonly detail?: string
  readonly tone?: 'normal' | 'accent' | 'muted'
  readonly label: string
  readonly tip?: string
  readonly iconOnly?: boolean
}
