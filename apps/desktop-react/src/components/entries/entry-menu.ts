import type { ReactNode } from 'react'
import { create } from 'zustand'
import type { ContentRef } from '../../workbench/kinds'

export type EntryMenuTarget =
  | { readonly kind: 'item'; readonly itemId: string }
  | { readonly kind: 'ref'; readonly ref: ContentRef }

export interface EntryMenuState {
  readonly target: EntryMenuTarget
  readonly x: number
  readonly y: number
  readonly rows?: (done: () => void) => ReactNode
}

export const useEntryMenu = create<{ open: EntryMenuState | null }>(() => ({ open: null }))

export function openEntryMenu(next: EntryMenuState): void {
  useEntryMenu.setState({ open: next })
}

export function closeEntryMenu(): void {
  useEntryMenu.setState({ open: null })
}
