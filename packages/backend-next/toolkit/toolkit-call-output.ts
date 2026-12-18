import { promises as fs } from 'node:fs'
import type { Clock } from '@onething/backend-next/clock'
import { SignalBatch, type SignalBus } from '@onething/backend-next/signal'
import { CallScreen } from './toolkit-call-screen.js'
import { TOOL_OUTPUT_SIGNAL } from './toolkit-live-output.js'
import type { OutputLog } from './toolkit-output-log.js'

export const CALL_LOG_FLUSH_MS = 500

export const CALL_TAIL_LINES = 20

export const CALL_TAIL_READ_BYTES = 64 * 1024

export interface CallOutputOptions {
  readonly clock: Clock
  readonly signals: SignalBus
  readonly sessionId: string
  readonly runId: string
  readonly callId: string
  readonly openLog: () => OutputLog
}

export class CallOutput {
  private readonly live: SignalBatch<object>
  private screen: CallScreen | null = null
  private log: OutputLog | null = null
  private cancelFlush: (() => void) | null = null
  private wrote = false
  private closed = false

  constructor(private readonly options: CallOutputOptions) {
    this.live = new SignalBatch(options.signals, options.clock, TOOL_OUTPUT_SIGNAL, { sessionId: options.sessionId, runId: options.runId, toolCallId: options.callId })
  }

  write(text: string): void {
    if (text === '' || this.closed) return
    this.wrote = true
    this.live.write(text)
    this.screen ??= new CallScreen()
    const screen = this.screen
    screen.write(text, () => { this.logged().write(screen.settledText('scrollback')) })
    this.cancelFlush ??= this.options.clock.setTimeout(() => {
      this.cancelFlush = null
      void screen.parsed().then(() => { if (!this.closed) this.logged().write(screen.settledText('cursor')) })
    }, CALL_LOG_FLUSH_MS)
  }

  file(): string {
    return this.logged().file
  }

  async tail(): Promise<string> {
    const log = this.logged()
    if (this.screen !== null && !this.closed) {
      await this.screen.parsed()
      if (!this.closed) log.write(this.screen.settledText('cursor'))
    }
    await log.flushed()
    const handle = await fs.open(log.file, 'r').catch(() => null)
    if (handle === null) return ''
    try {
      const { size } = await handle.stat()
      const length = Math.min(size, CALL_TAIL_READ_BYTES)
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length)
      const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n')
      if (lines.at(-1) === '') lines.pop()
      return lines.slice(length < size ? 1 : 0).slice(-CALL_TAIL_LINES).join('\n')
    } finally {
      await handle.close()
    }
  }

  async end(resultText: string): Promise<void> {
    const rest = await this.close()
    await this.logged().end(this.wrote ? rest : resultText === '' ? '' : `${resultText}\n`)
  }

  async discard(): Promise<void> {
    await this.close()
    if (this.log === null) return
    await this.log.end('')
    await this.log.remove()
  }

  async remove(): Promise<void> {
    await this.log?.remove()
  }

  private async close(): Promise<string> {
    this.closed = true
    this.cancelFlush?.()
    this.cancelFlush = null
    this.live.flush()
    return this.screen === null ? '' : this.screen.restText().catch(() => '')
  }

  private logged(): OutputLog {
    this.log ??= this.options.openLog()
    return this.log
  }
}
