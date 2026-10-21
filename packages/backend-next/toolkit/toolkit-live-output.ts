import type { Clock } from '@onething/backend-next/clock'
import type { SignalBus } from '@onething/backend-next/signal'

export const TOOL_OUTPUT_SIGNAL = 'tool.output'

export const TOOL_OUTPUT_BATCH_MS = 16

export interface ToolOutputSignal {
  readonly sessionId: string
  readonly runId: string
  readonly toolCallId: string
  readonly seq: number
  readonly text: string
}

export interface ToolOutputSource {
  readonly sessionId: string
  readonly runId: string
  readonly toolCallId: string
}

export class ToolLiveOutput {
  private pending = ''
  private seq = 0
  private cancelBatch: (() => void) | null = null

  constructor(
    private readonly signals: SignalBus,
    private readonly clock: Clock,
    private readonly source: ToolOutputSource,
  ) {}

  write(text: string): void {
    if (text.length === 0) return
    this.pending += text
    this.cancelBatch ??= this.clock.setTimeout(() => { this.flush() }, TOOL_OUTPUT_BATCH_MS)
  }

  flush(): void {
    this.cancelBatch?.()
    this.cancelBatch = null
    if (this.pending.length === 0) return
    this.seq += 1
    const signal: ToolOutputSignal = { ...this.source, seq: this.seq, text: this.pending }
    this.pending = ''
    this.signals.emit(TOOL_OUTPUT_SIGNAL, signal)
  }
}
