import { useExposeStore } from './store'

export function openThread(threadId: string): void {
  useExposeStore.getState().enterSession(threadId)
}
