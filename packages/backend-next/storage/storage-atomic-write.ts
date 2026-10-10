/**
 * 原子写:整个 store 只有这一只原语。写 `<dir>/.<name>.<pid>.<随机>.tmp` → fsync → rename 覆盖目标 → fsync 父目录。
 * 读者永远只会看到旧的整份或新的整份,不会看到半截。JSONL 追加不走它(走 `Ledger`)。
 */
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

/** 目录项的持久化要单独 fsync 父目录;平台不支持对目录 fsync 时(Windows)静默跳过。 */
export async function fsyncDir(dir: string): Promise<void> {
  let handle: fs.FileHandle | undefined
  try {
    handle = await fs.open(dir, 'r')
    await handle.sync()
  } catch {
    // 不支持就算了:这是尽力而为的一步,不改变写成功与否
  } finally {
    await handle?.close()
  }
}
