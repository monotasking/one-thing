import { useSyncExternalStore } from 'react'


export interface HomeDirPort {
  get(): Promise<string | null>
}

let port: HomeDirPort | undefined

function resetHomeDir(): void {
  value = null
  started = false
  emit()
}

export function configureHomeDirPort(next: HomeDirPort | undefined): void {
  port = next
  resetHomeDir()
}

async function realPort(): Promise<string | null> {
  const { filesBackend } = await import('./files-source')
  return filesBackend().homeDir()
}

let value: string | null = null
let started = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function start(): void {
  if (started) return
  started = true
  const once = port ? port.get() : realPort()
  void once
    .then((next) => {
      if (next === value) return
      value = next
      emit()
    })
    .catch(() => {})
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  start()
  return () => {
    listeners.delete(listener)
  }
}

const snapshot = (): string | null => value

export function useHomeDir(): string | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    listeners.clear()
    resetHomeDir()
  })
}
