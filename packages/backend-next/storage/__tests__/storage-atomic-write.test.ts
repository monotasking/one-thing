import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeAtomic } from '../storage-atomic-write.js'

let dir: string
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atomic-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('writeAtomic', () => {
  it('写整份、覆盖整份、不留临时文件、建缺的目录', async () => {
    const file = path.join(dir, 'deep', 'x.json')
    await writeAtomic(file, '1')
    await writeAtomic(file, '22')
    expect(await fs.readFile(file, 'utf8')).toBe('22')
    expect(await fs.readdir(path.join(dir, 'deep'))).toEqual(['x.json'])
  })
})
