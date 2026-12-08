import { useExposeStore } from '../expose/store'


export interface ComposerReference {
  kindId: string
  ref: unknown
}

export type ComposerReferenceSink = (reference: ComposerReference) => void

const sinks = new Map<string, ComposerReferenceSink>()

export function configureComposerReferenceSink(
  sessionId: string,
  next: ComposerReferenceSink,
): () => void {
  sinks.set(sessionId, next)
  return () => {
    if (sinks.get(sessionId) === next) sinks.delete(sessionId)
  }
}

export function insertComposerReference(
  reference: ComposerReference,
  sessionId?: string,
): boolean {
  const target = sessionId ?? useExposeStore.getState().currentSessionId
  const sink = sinks.get(target)
  if (!sink) return false
  sink(reference)
  return true
}

export function resetComposerReferenceSink(): void {
  sinks.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetComposerReferenceSink)
}
