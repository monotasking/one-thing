export interface AsyncSource {
  subscribe(listener: () => void): () => void
  isPending(key?: string): boolean
}

export const IDLE_ASYNC_SOURCE: AsyncSource = {
  subscribe: () => () => undefined,
  isPending: () => false,
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
