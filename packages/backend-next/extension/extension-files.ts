import { promises as fs, watch } from 'node:fs'
import path from 'node:path'

export interface FileAccess {
  readText(file: string, options?: { readonly limitBytes?: number }): Promise<string | null>
  readBytes(file: string, limitBytes: number): Promise<Buffer | null>
  watch(file: string, onChange: () => void): () => void
}

export const nodeFileAccess: FileAccess = {
  async readBytes(file, limitBytes) {
    const stat = await fs.stat(file).catch(() => null)
    if (stat === null || !stat.isFile()) return null
    const buffer = stat.size > limitBytes ? null : await fs.readFile(file).catch(() => null)
    const bytes = buffer?.length ?? stat.size
    if (bytes > limitBytes) throw new Error(`${path.basename(file)} 有 ${bytes} 字节,超过上限 ${limitBytes} 字节`)
    return buffer
  },
  async readText(file, options = {}) {
    let buffer: Buffer
    try {
      buffer = await fs.readFile(file)
    } catch {
      return null
    }
    const limit = options.limitBytes
    if (limit === undefined || buffer.length <= limit) return buffer.toString('utf8')
    return `${buffer.subarray(0, limit).toString('utf8').replace(/�+$/, '')}\n[截断:共 ${buffer.length} 字节,只给前 ${limit} 字节]`
  },
  watch(file, onChange) {
    const name = path.basename(file)
    try {
      const watcher = watch(path.dirname(file), { persistent: false }, (_event, changed) => {
        if (changed === null || changed === name) onChange()
      })
      watcher.on('error', () => {})
      return () => watcher.close()
    } catch {
      return () => {}
    }
  },
}
