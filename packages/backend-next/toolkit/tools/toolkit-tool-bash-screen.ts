import headless, { type IBuffer } from '@xterm/headless'

export const SCREEN_COLUMNS = 120

export const SCREEN_ROWS = 40

export const SCREEN_SCROLLBACK_LINES = 10_000

export interface ScreenText {
  readonly text: string
  readonly droppedEarlyLines: boolean
}

export class BashScreen {
  private readonly terminal = new headless.Terminal({ cols: SCREEN_COLUMNS, rows: SCREEN_ROWS, scrollback: SCREEN_SCROLLBACK_LINES, allowProposedApi: true })
  private readonly firstLine = this.terminal.registerMarker(0)

  write(data: string): void {
    this.terminal.write(data)
  }

  async finish(): Promise<ScreenText> {
    await new Promise<void>((resolve) => { this.terminal.write('', resolve) })
    const buffer = this.terminal.buffer.normal
    const lines = logicalLines(buffer, 0, buffer.length)
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    const droppedEarlyLines = this.firstLine === undefined || this.firstLine.isDisposed
    this.terminal.dispose()
    return { text: lines.join('\n'), droppedEarlyLines }
  }
}

export function logicalLines(buffer: IBuffer, from: number, to: number): string[] {
  const lines: string[] = []
  for (let index = from; index < to; index++) {
    const line = buffer.getLine(index)
    if (line === undefined) continue
    const continued = index + 1 < to && buffer.getLine(index + 1)?.isWrapped === true
    const text = line.translateToString(!continued)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines
}
