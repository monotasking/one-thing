import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Ref } from '@onething/contract/shapes'
import { writeAtomic } from './storage-atomic-write.js'

export class BlobStore {
  constructor(readonly dir: string) {}

  async put(bytes: Uint8Array | string, mime?: string): Promise<Ref> {
    const buffer = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes)
    const hash = createHash('sha256').update(buffer).digest('hex')
    const target = path.join(this.dir, hash)
    const exists = await fs.stat(target).then(() => true, () => false)
    if (!exists) await writeAtomic(target, buffer)
    return mime === undefined ? { hash, bytes: buffer.length } : { hash, bytes: buffer.length, mime }
  }

  async linkFrom(source: BlobStore, hash: string): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true })
    await fs.link(path.join(source.dir, hash), path.join(this.dir, hash)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err
    })
  }

  async get(hash: string): Promise<Buffer> {
    return fs.readFile(path.join(this.dir, hash))
  }

  async has(hash: string): Promise<boolean> {
    return fs.stat(path.join(this.dir, hash)).then(() => true, () => false)
  }

  async list(): Promise<string[]> {
    return fs.readdir(this.dir).then((names) => names.filter((n) => !n.startsWith('.')).sort(), () => [])
  }
}
