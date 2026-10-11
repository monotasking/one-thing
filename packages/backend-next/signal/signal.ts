export type SignalListener<T = unknown> = (payload: T) => void

export class SignalBus {
  private readonly listeners = new Map<string, Set<SignalListener>>()
  private readonly any = new Set<(name: string, payload: unknown) => void>()

  emit<T>(name: string, payload: T): void {
    for (const listener of this.listeners.get(name) ?? []) listener(payload)
    for (const listener of this.any) listener(name, payload)
  }

  on<T>(name: string, listener: SignalListener<T>): () => void {
    const set = this.listeners.get(name) ?? new Set()
    set.add(listener as SignalListener)
    this.listeners.set(name, set)
    return () => { set.delete(listener as SignalListener) }
  }

  onAny(listener: (name: string, payload: unknown) => void): () => void {
    this.any.add(listener)
    return () => { this.any.delete(listener) }
  }
}
