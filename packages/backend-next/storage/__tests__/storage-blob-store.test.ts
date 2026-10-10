import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BlobStore } from '../storage-blob-store.js'

let dir: string
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blob-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('BlobStore', () => {
  it('内容寻址:同一内容只存一份,读回逐字节相等', async () => {
    const blobs = new BlobStore(path.join(dir, 'blobs'))
    const a = await blobs.put('hello 世界', 'text/plain')
    const b = await blobs.put(Buffer.from('hello 世界', 'utf8'))
    expect(a.hash).toBe(b.hash)
    expect(a.bytes).toBe(Buffer.byteLength('hello 世界', 'utf8'))
    expect(a.mime).toBe('text/plain')
    expect(await blobs.list()).toEqual([a.hash])
    expect((await blobs.get(a.hash)).toString('utf8')).toBe('hello 世界')
    expect(await blobs.has('nope')).toBe(false)
    expect(await fs.readdir(path.join(dir, 'blobs'))).toEqual([a.hash]) // 没有留下 .tmp
  })
})
