import { promises as fs } from 'node:fs'
import path from 'node:path'
import { earlierFileOf, segmentFirstLine } from '@onething/backend-next/handle'
import type { Logger } from '@onething/backend-next/logging'

export interface OutputLogOptions {
  readonly file: string
  readonly limitBytes: number
  readonly log: Logger
}

export class OutputLog {
  readonly file: string
  readonly closed: Promise<void>
  private readonly earlierFile: string
  private links: readonly string[] = []
  private pending = ''
  private writing: Promise<void>
  private handle: fs.FileHandle | null = null
  private bytes = 0
  private lines = 0
  private broken = false
  private markClosed: () => void = () => {}

  constructor(private readonly options: OutputLogOptions) {
    this.file = options.file
    this.earlierFile = earlierFileOf(options.file)
    this.closed = new Promise((resolve) => { this.markClosed = resolve })
    this.writing = this.guarded(async () => { await this.startFile() })
  }

  get files(): readonly string[] {
    return [this.file, ...this.links].flatMap((file) => [file, earlierFileOf(file)])
  }

  linkTo(target: string): Promise<void> {
    const linked = this.writing.then(async () => {
      await linkSegments(this.file, target)
      this.links = [...this.links, target]
    })
    this.writing = linked.catch(() => undefined)
    return linked
  }

  write(text: string): void {
    if (text === '' || this.broken) return
    const scheduled = this.pending !== ''
    this.pending += text
    if (!scheduled) this.writing = this.writing.then(() => this.guarded(() => this.writePending()))
  }

  flushed(): Promise<void> {
    return this.writing
  }

  async end(text: string): Promise<void> {
    this.write(text)
    await this.writing
    await this.handle?.close().catch(() => undefined)
    this.handle = null
    this.markClosed()
  }

  async remove(): Promise<void> {
    await Promise.all([this.file, this.earlierFile].map((file) => fs.rm(file, { force: true })))
  }

  private async guarded(step: () => Promise<void>): Promise<void> {
    if (this.broken) return
    try {
      await step()
    } catch (err) {
      this.broken = true
      this.pending = ''
      this.options.log.warn('output log write failed, the rest is not kept', { file: this.file, err })
    }
  }

  private async startFile(): Promise<fs.FileHandle> {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const handle = await fs.open(this.file, 'w', 0o600)
    this.handle = handle
    this.bytes = 0
    return handle
  }

  private async writePending(): Promise<void> {
    const text = this.pending
    this.pending = ''
    const halfLimit = Math.floor(this.options.limitBytes / 2)
    for (const piece of linePieces(text, halfLimit)) {
      if (this.bytes > 0 && this.bytes + piece.length > halfLimit) await this.startNextFile()
      await this.handle?.writeFile(piece)
      this.bytes += piece.length
      this.lines += countNewlines(piece)
    }
  }

  private async startNextFile(): Promise<void> {
    await this.handle?.close()
    await fs.rename(this.file, this.earlierFile)
    const handle = await this.startFile()
    const firstLine = Buffer.from(`${segmentFirstLine(this.lines + 1, this.earlierFile)}\n`, 'utf8')
    await handle.writeFile(firstLine)
    this.bytes = firstLine.length
    await this.renewLinks()
  }

  private async renewLinks(): Promise<void> {
    const renewed = await Promise.all(this.links.map(async (link) => {
      try {
        await fs.rename(link, earlierFileOf(link))
        await fs.link(this.file, link)
        return [link]
      } catch (err) {
        this.options.log.warn('output log link could not follow the next file', { file: this.file, link, err })
        return []
      }
    }))
    this.links = renewed.flat()
  }
}

export async function linkSegments(file: string, target: string): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  await fs.link(file, target)
  await fs.link(earlierFileOf(file), earlierFileOf(target)).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
  })
}

function countNewlines(bytes: Buffer): number {
  let count = 0
  for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) count += 1
  return count
}

function linePieces(text: string, limitBytes: number): Buffer[] {
  const bytes = Buffer.from(text, 'utf8')
  const pieces: Buffer[] = []
  let start = 0
  while (bytes.length - start > limitBytes) {
    const newline = bytes.lastIndexOf(10, start + limitBytes - 1)
    const end = newline > start ? newline + 1 : start + limitBytes
    pieces.push(bytes.subarray(start, end))
    start = end
  }
  if (start < bytes.length) pieces.push(bytes.subarray(start))
  return pieces
}
