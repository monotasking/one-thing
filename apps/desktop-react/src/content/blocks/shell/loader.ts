import type { BlockDef } from '../registry'


type Entry =
  | { status: 'pending'; promise: Promise<unknown> }
  | { status: 'done' }
  | { status: 'error'; error: unknown }

const ENTRIES = new Map<string, Entry>()

export function readBlockLoader(def: BlockDef): void {
  if (!def.loader) return
  const cached = ENTRIES.get(def.kind)
  if (cached) {
    if (cached.status === 'done') return
    if (cached.status === 'error') throw cached.error
    throw cached.promise
  }
  const promise = Promise.resolve()
    .then(() => def.loader?.())
    .then(
      () => ENTRIES.set(def.kind, { status: 'done' }),
      (error: unknown) => ENTRIES.set(def.kind, { status: 'error', error }),
    )
  ENTRIES.set(def.kind, { status: 'pending', promise })
  throw promise
}

export function clearBlockLoaderCache(): void {
  ENTRIES.clear()
}
