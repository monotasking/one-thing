import headless, { type IMarker } from '@xterm/headless'
import { SCREEN_COLUMNS, SCREEN_ROWS, SCREEN_SCROLLBACK_LINES, logicalLines } from './tools/toolkit-tool-bash-screen.js'

export const LOG_WRITE_PIECE_CHARS = 8 * 1024

export type SettledUpTo = 'scrollback' | 'cursor'

export class CallScreen {
  private readonly terminal = new headless.Terminal({ cols: SCREEN_COLUMNS, rows: SCREEN_ROWS, scrollback: SCREEN_SCROLLBACK_LINES, allowProposedApi: true, scrollOnEraseInDisplay: true })
  private unwritten: IMarker | undefined = this.terminal.registerMarker(0)

  write(data: string, parsed: () => void): void {
    for (let start = 0; start < data.length; start += LOG_WRITE_PIECE_CHARS) this.terminal.write(data.slice(start, start + LOG_WRITE_PIECE_CHARS), parsed)
  }

  parsed(): Promise<void> {
    return new Promise((resolve) => { this.terminal.write('', resolve) })
  }

  settledText(upTo: SettledUpTo): string {
    const buffer = this.terminal.buffer.normal
    if (this.terminal.buffer.active.type !== 'normal') return ''
    const from = this.firstUnwritten()
    let to = upTo === 'scrollback' ? buffer.baseY : buffer.baseY + buffer.cursorY
    while (to > from && buffer.getLine(to)?.isWrapped === true) to -= 1
    if (to <= from) return ''
    const text = logicalLines(buffer, from, to).map((line) => `${line}\n`).join('')
    this.unwritten?.dispose()
    this.unwritten = this.terminal.registerMarker(to - (buffer.baseY + buffer.cursorY))
    return text
  }

  async restText(): Promise<string> {
    await this.parsed()
    const buffer = this.terminal.buffer.normal
    const lines = logicalLines(buffer, this.firstUnwritten(), buffer.length)
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    this.terminal.dispose()
    return lines.map((line) => `${line}\n`).join('')
  }

  private firstUnwritten(): number {
    return this.unwritten === undefined || this.unwritten.isDisposed ? 0 : this.unwritten.line
  }
}
