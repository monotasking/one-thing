import { useEffect, useState } from 'react'
import { mediaRouter, type MediaReadFileResponse } from '@shared/ipc/media'


export interface MediaImageState {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly src?: string
}

export interface MediaImagePort {
  readFile(fileName: string): Promise<MediaReadFileResponse>
}

let port: MediaImagePort | undefined
let pending: Promise<MediaImagePort> | undefined

export function configureMediaImagePort(next: MediaImagePort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<MediaImagePort> {
  const { onethingClient } = await import('../platform/connection')
  const api = (await onethingClient()).api(mediaRouter)
  return { readFile: (fileName) => api.readFile({ fileName }) }
}

function mediaImagePort(): Promise<MediaImagePort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

interface ReadEntry {
  result: Promise<string | undefined>
  readers: number
  settled: boolean
  value?: string
}
const reads = new Map<string, ReadEntry>()

function acquireMediaImage(fileName: string): { result: Promise<string | undefined>; release: () => void } {
  let entry = reads.get(fileName)
  if (!entry) {
    const made: ReadEntry = { result: Promise.resolve(undefined), readers: 0, settled: false }
    made.result = (async () => {
      try {
        const { dataUrl } = await (await mediaImagePort()).readFile(fileName)
        made.value = dataUrl || undefined
        return made.value
      } catch {
        return undefined
      } finally {
        made.settled = true
        if (made.readers === 0 && reads.get(fileName) === made) reads.delete(fileName)
      }
    })()
    reads.set(fileName, made)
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
      if (held.readers === 0 && held.settled && reads.get(fileName) === held) reads.delete(fileName)
    },
  }
}

export function peekMediaImage(fileName: string): string | undefined {
  const entry = reads.get(fileName)
  return entry?.settled ? entry.value : undefined
}

export function useMediaImage(fileName: string | undefined): MediaImageState {
  const [loaded, setLoaded] = useState<{ fileName: string; state: MediaImageState }>()

  useEffect(() => {
    if (!fileName) return
    let current = true
    const lease = acquireMediaImage(fileName)
    void lease.result.then((src) => {
      if (current) setLoaded({ fileName, state: src ? { status: 'ready', src } : { status: 'unavailable' } })
    })
    return () => {
      current = false
      lease.release()
    }
  }, [fileName])

  if (!fileName) return { status: 'unavailable' }
  if (loaded?.fileName === fileName) return loaded.state
  const cached = peekMediaImage(fileName)
  return cached ? { status: 'ready', src: cached } : { status: 'loading' }
}

export function resetMediaImageCacheForTest(): void {
  reads.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    reads.clear()
  })
}
