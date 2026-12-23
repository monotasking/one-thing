import { create } from 'zustand'
import type { ContentRef } from '../../workbench/kinds'

export type EntryMenuTarget =
  | { readonly kind: 'item'; readonly itemId: string }
  | { readonly kind: 'ref'; readonly ref: ContentRef }

export interface EntryMenuState {
  readonly target: EntryMenuTarget
  readonly leafId?: string
  readonly x: number
  readonly y: number
}

export const useEntryMenu = create<{ open: EntryMenuState | null }>(() => ({ open: null }))

export function openEntryMenu(next: EntryMenuState): void {
  useEntryMenu.setState({ open: next })
}

export function closeEntryMenu(): void {
  useEntryMenu.setState({ open: null })
}
