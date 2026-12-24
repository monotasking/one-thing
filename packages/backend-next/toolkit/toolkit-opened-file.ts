import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'

export interface OpenedFileFacts {
  readonly size: number
  readonly isFile: boolean
  readonly isDirectory: boolean
}

export interface OpenedFile {
  readonly path: string
  readonly realPath: string
  facts(): Promise<OpenedFileFacts>
  head(bytes: number): Promise<Buffer>
  bytes(): Promise<Buffer>
  lines(): AsyncIterable<string>
  replace(content: string): Promise<void>
}

export class FileOnDisk implements OpenedFile {
  constructor(readonly path: string, readonly realPath: string, private readonly access: 'read' | 'write') {}

  async facts(): Promise<OpenedFileFacts> {
    const stat = await fs.stat(this.realPath)
    return { size: stat.size, isFile: stat.isFile(), isDirectory: stat.isDirectory() }
  }

  async head(bytes: number): Promise<Buffer> {
    const handle = await fs.open(this.realPath, 'r')
    try {
      const buffer = Buffer.alloc(bytes)
      const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  }

  bytes(): Promise<Buffer> {
    return fs.readFile(this.realPath)
  }

  async *lines(): AsyncGenerator<string> {
    const stream = createReadStream(this.realPath, { encoding: 'utf8' })
    const reader = createInterface({ input: stream, crlfDelay: Infinity })
    try {
      yield* reader
    } finally {
      reader.close()
      stream.destroy()
    }
  }

  async replace(content: string): Promise<void> {
    if (this.access !== 'write') throw new Error(`${this.path} 是按只读打开的,不能写`)
    await fs.mkdir(path.dirname(this.realPath), { recursive: true })
    await fs.writeFile(this.realPath, content)
  }
}
