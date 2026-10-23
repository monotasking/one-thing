import type { TerminalChunk } from '@onething/contract/terminal'

export interface TerminalReplayAnswer {
  readonly chunks: readonly TerminalChunk[]
  readonly lastSeq: number
  readonly dropped: { readonly fromSeq: number; readonly toSeq: number } | null
}

export class TerminalReplay {
  private readonly chunks: TerminalChunk[] = []
  private chars = 0
  private lastSeq = 0
  private droppedThrough = 0

  constructor(private readonly maxChars: number) {}

  push(chunk: TerminalChunk): void {
    this.chunks.push({ seq: chunk.seq, text: chunk.text })
    this.chars += chunk.text.length
    this.lastSeq = chunk.seq
    while (this.chunks.length > 1 && this.chars > this.maxChars) {
      const [dropped] = this.chunks.splice(0, 1)
      this.chars -= dropped.text.length
      this.droppedThrough = dropped.seq
    }
  }

  after(afterSeq: number): TerminalReplayAnswer {
    return {
      chunks: this.chunks.filter((chunk) => chunk.seq > afterSeq),
      lastSeq: this.lastSeq,
      dropped: this.droppedThrough > afterSeq ? { fromSeq: afterSeq + 1, toSeq: this.droppedThrough } : null,
    }
  }
}
