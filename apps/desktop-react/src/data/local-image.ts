import { useEffect, useState } from 'react'
import { filesBackend } from './files-source'


export interface LocalImageState {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly src?: string
}

export type LocalImageReader = (path: string) => Promise<string | null>

let port: LocalImageReader | null | undefined

export function configureLocalImagePort(reader: LocalImageReader | null | undefined): void {
  port = reader
}

const backendReader: LocalImageReader = (path) => {
  const backend = filesBackend()
  const read = backend.pictureSource
  return read ? read.call(backend, path) : Promise.resolve(null)
}

function readerOf(): LocalImageReader | undefined {
  if (port !== undefined) return port ?? undefined
  return filesBackend().pictureSource ? backendReader : undefined
}

interface ReadEntry {
  result: Promise<string | undefined>
  readers: number
  settled: boolean
  value?: string
}
const reads = new Map<string, ReadEntry>()

function acquireLocalImage(path: string, reader: LocalImageReader): { result: Promise<string | undefined>; release: () => void } {
  let entry = reads.get(path)
  if (!entry) {
    const made: ReadEntry = { result: Promise.resolve(undefined), readers: 0, settled: false }
    made.result = (async () => {
      try {
        const dataUrl = await reader(path)
        made.value = dataUrl || undefined
        return made.value
      } catch {
        return undefined
      } finally {
        made.settled = true
        if (made.readers === 0 && reads.get(path) === made) reads.delete(path)
      }
    })()
    reads.set(path, made)
    entry = made
  }
  entry.readers += 1
  const held = entry
  let released = false
  return {
    result: held.result,
    release: () => {
      if (released) return
      released = true
      held.readers -= 1
      if (held.readers === 0 && held.settled && reads.get(path) === held) reads.delete(path)
    },
  }
}

export function peekLocalImage(path: string): string | undefined {
  const entry = reads.get(path)
  return entry?.settled ? entry.value : undefined
}

export function useLocalImage(path: string | undefined): LocalImageState {
  const reader = path ? readerOf() : undefined
  const [loaded, setLoaded] = useState<{ path: string; state: LocalImageState }>()

  useEffect(() => {
    if (!path || !reader) return
    let current = true
    const lease = acquireLocalImage(path, reader)
    void lease.result.then((src) => {
      if (current) setLoaded({ path, state: src ? { status: 'ready', src } : { status: 'unavailable' } })
    })
    return () => {
      current = false
      lease.release()
    }
  }, [path, reader])

  if (!path || !reader) return { status: 'unavailable' }
  if (loaded?.path === path) return loaded.state
  const cached = peekLocalImage(path)
  return cached ? { status: 'ready', src: cached } : { status: 'loading' }
}

export function resetLocalImageCacheForTest(): void {
  reads.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    reads.clear()
  })
}
