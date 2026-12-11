import { useSyncExternalStore } from 'react'
import { ONETHING_ICON_PACK } from './icon-packs/onething'
import { sanitizeIconSlots, type IconAsset, type IconPack } from './icon-pack'


export interface IconPackPort {
  start(onPack: (pack: IconPack | null) => void): Promise<() => void>
}

let port: IconPackPort | undefined
let overrides: Readonly<Record<string, IconAsset>> = {}
let activeId = 'builtin'
let source: 'builtin' | 'extension' = 'builtin'
let started = false
let generation = 0
let stop: (() => void) | undefined
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function apply(pack: IconPack | null): void {
  overrides = pack ? sanitizeIconSlots(pack.slots) : {}
  activeId = pack?.id ?? 'builtin'
  source = pack && pack.id !== 'builtin' ? 'extension' : 'builtin'
  emit()
}

async function realPort(): Promise<IconPackPort> {
  const { NextIconPacks } = await import('./next/icon-pack-next')
  return new NextIconPacks()
}

function ensureStarted(): void {
  if (started) return
  started = true
  const mine = ++generation
  void (async () => {
    const chosen = port ?? await realPort()
    const off = await chosen.start(apply)
    if (mine !== generation) {
      off()
      return
    }
    stop = off
  })().catch(() => {
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  ensureStarted()
  return () => {
    listeners.delete(listener)
  }
}

export function configureIconPackPort(next: IconPackPort | undefined): void {
  generation += 1
  stop?.()
  stop = undefined
  started = false
  port = next
  overrides = {}
  activeId = 'builtin'
  source = 'builtin'
  emit()
}

export function resetIconPackSource(): void {
  configureIconPackPort(undefined)
}

export function iconAssetFor(slot: string): IconAsset | undefined {
  return overrides[slot] ?? ONETHING_ICON_PACK.slots[slot]
}

export function iconPackState(): { id: string; source: 'builtin' | 'extension'; overlayCount: number } {
  return { id: activeId, source, overlayCount: Object.keys(overrides).length }
}

export function useIconAsset(slot: string): IconAsset | undefined {
  return useSyncExternalStore(subscribe, () => iconAssetFor(slot))
}

export { ONETHING_ICON_PACK }

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    generation += 1
    stop?.()
    stop = undefined
    started = false
    listeners.clear()
  })
}
