import { promises as fs, watch, type Dirent } from 'node:fs'
import path from 'node:path'

export type FileKind = 'file' | 'directory' | 'symlink' | 'other'

export interface DirEntry {
  readonly name: string
  readonly kind: FileKind
}

export interface FileStat {
  readonly kind: Exclude<FileKind, 'symlink'>
  readonly bytes: number
  readonly modifiedMs: number
}

export interface FileHead {
  readonly bytes: Buffer
  readonly totalBytes: number
}

export interface FileAccess {
  readText(file: string, options?: { readonly limitBytes?: number }): Promise<string | null>
  readBytes(file: string, limitBytes: number): Promise<Buffer | null>
  readHead(file: string, limitBytes: number): Promise<FileHead | null>
  list(dir: string): Promise<DirEntry[] | null>
  stat(file: string): Promise<FileStat | null>
  realpath(file: string): Promise<string | null>
  watch(file: string, onChange: () => void): () => void
}

function kindOf(entry: Pick<Dirent, 'isFile' | 'isDirectory' | 'isSymbolicLink'>): FileKind {
  if (entry.isSymbolicLink()) return 'symlink'
  if (entry.isFile()) return 'file'
  if (entry.isDirectory()) return 'directory'
  return 'other'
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
  async readHead(file, limitBytes) {
    const handle = await fs.open(file, 'r').catch(() => null)
    if (handle === null) return null
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) return null
      const buffer = Buffer.alloc(Math.min(stat.size, limitBytes))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return { bytes: buffer.subarray(0, bytesRead), totalBytes: stat.size }
    } finally {
      await handle.close()
    }
  },
  async list(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => null)
    return entries === null ? null : entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }))
  },
  async stat(file) {
    const stat = await fs.stat(file).catch(() => null)
    if (stat === null) return null
    const kind = kindOf(stat)
    return { kind: kind === 'symlink' ? 'other' : kind, bytes: stat.size, modifiedMs: stat.mtimeMs }
  },
  async realpath(file) {
    return fs.realpath(file).catch(() => null)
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
