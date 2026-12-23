import headless, { type IBuffer, type IBufferLine } from '@xterm/headless'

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
    const next = index + 1 < to ? buffer.getLine(index + 1) : undefined
    const text = next?.isWrapped === true ? line.translateToString(false, 0, wrappedLength(line, next)) : line.translateToString(true)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines
}

function wrappedLength(line: IBufferLine, next: IBufferLine): number {
  const last = line.getCell(line.length - 1)
  const pushedWideCharDown = last?.getChars() === '' && last.getWidth() === 1 && next.getCell(0)?.getWidth() === 2
  return pushedWideCharDown ? line.length - 1 : line.length
}
