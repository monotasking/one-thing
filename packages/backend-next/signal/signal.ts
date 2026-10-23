import type { Clock } from '@onething/backend-next/clock'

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

export const SIGNAL_BATCH_MS = 16

export interface SignalBatchFrame {
  readonly seq: number
  readonly text: string
}

export class SignalBatch<Source extends object> {
  private pending = ''
  private seq = 0
  private cancelBatch: (() => void) | null = null

  constructor(
    private readonly signals: { emit(name: string, payload: Source & SignalBatchFrame): void },
    private readonly clock: Clock,
    private readonly name: string,
    private readonly source: Source,
  ) {}

  write(text: string): void {
    if (text.length === 0) return
    this.pending += text
    this.cancelBatch ??= this.clock.setTimeout(() => { this.flush() }, SIGNAL_BATCH_MS)
  }

  flush(): void {
    this.cancelBatch?.()
    this.cancelBatch = null
    if (this.pending.length === 0) return
    this.seq += 1
    const text = this.pending
    this.pending = ''
    this.signals.emit(this.name, { ...this.source, seq: this.seq, text })
  }
}
