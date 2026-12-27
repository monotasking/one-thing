import { sessionRefOf, sessionShownIn } from '../content/session-ref'
import { useWorkbenchStore } from '../workbench/store'
import { useExposeStore } from './store'

export function openThread(threadId: string): void {
  useExposeStore.getState().enterSession(threadId)
}

export function toggleThread(threadId: string): void {
  const { regions, closeRef } = useWorkbenchStore.getState()
  if (sessionShownIn(regions, threadId)) closeRef(sessionRefOf(threadId))
  else openThread(threadId)
}
