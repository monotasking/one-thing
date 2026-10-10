/**
 * blob 库:内容寻址。`put(bytes)` 算 sha256,写到 `<dir>/<hash>`,返回引用;同一内容只存一份。
 * 谁写引用谁持有:账本先写 blob、再写带 `Ref` 的记录(先写 blob 再写引用,GC 才不会误删)。
 */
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
