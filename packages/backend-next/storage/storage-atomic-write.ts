import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export async function writeAtomic(absolutePath: string, bytes: string | Uint8Array): Promise<void> {
  const dir = path.dirname(absolutePath)
  const tmp = path.join(dir, `.${path.basename(absolutePath)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  await fs.mkdir(dir, { recursive: true })
  const handle = await fs.open(tmp, 'w', 0o600)
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await fs.rename(tmp, absolutePath)
  } catch (err) {
    await fs.rm(tmp, { force: true })
    throw err
  }
  await fsyncDir(dir)
}

export async function fsyncDir(dir: string): Promise<void> {
  const handle = await fs.open(dir, 'r').catch(() => null)
  if (handle === null) return
  try {
    await handle.sync().catch(() => undefined)
  } finally {
    await handle.close()
  }
}
