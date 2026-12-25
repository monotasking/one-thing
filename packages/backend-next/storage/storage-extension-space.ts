import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ExtensionStorageKind } from '@onething/contract/extension-manifest'
import { writeAtomic } from './storage-atomic-write.js'

export const STORAGE_ENTRY_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i

export class ExtensionStorageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtensionStorageError'
  }
}

export interface StorageGate {
  check(): void
  run<T>(op: () => Promise<T>): Promise<T>
}

const ALWAYS_OPEN: StorageGate = { check: () => undefined, run: (op) => op() }

export class ExtensionStorageSpace {
  constructor(private readonly root: string, private readonly kinds: readonly ExtensionStorageKind[], private readonly gate: StorageGate = ALWAYS_OPEN, private readonly placedDir: string | null = null) {}

  dir(kind: ExtensionStorageKind): string {
    this.gate.check()
    this.assertKind(kind)
    if (kind !== 'placed') return path.join(this.root, kind)
    if (this.placedDir === null) throw new ExtensionStorageError('placed 类存储整个 store 只有一份,不按空间分')
    return this.placedDir
  }

  async readJson<T>(kind: ExtensionStorageKind, name: string): Promise<T | null> {
    return this.gate.run(async () => {
      try {
        return JSON.parse(await fs.readFile(this.fileOf(kind, name), 'utf8')) as T
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw err
      }
    })
  }

  async writeJson(kind: ExtensionStorageKind, name: string, value: unknown): Promise<void> {
    return this.gate.run(() => writeAtomic(this.fileOf(kind, name), `${JSON.stringify(value, null, 2)}\n`))
  }

  async writeText(kind: ExtensionStorageKind, name: string, text: string): Promise<string> {
    return this.gate.run(async () => {
      const file = this.fileOf(kind, name)
      await writeAtomic(file, text)
      return file
    })
  }

  async ensureDir(kind: ExtensionStorageKind, name?: string): Promise<string> {
    return this.gate.run(async () => {
      const dir = name === undefined ? this.dir(kind) : this.fileOf(kind, name)
      await fs.mkdir(dir, { recursive: true })
      return dir
    })
  }

  async remove(kind: ExtensionStorageKind, name: string): Promise<void> {
    return this.gate.run(() => fs.rm(this.fileOf(kind, name), { force: true, recursive: true }))
  }

  async list(kind: ExtensionStorageKind): Promise<string[]> {
    return this.gate.run(async () => {
      try {
        return (await fs.readdir(this.dir(kind))).filter((name) => STORAGE_ENTRY_NAME_PATTERN.test(name)).sort()
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw err
      }
    })
  }

  private fileOf(kind: ExtensionStorageKind, name: string): string {
    if (!name.split('/').every((part) => STORAGE_ENTRY_NAME_PATTERN.test(part))) throw new ExtensionStorageError(`存储条目名不合法:${name}(每一段字母数字开头,只许字母、数字、点、下划线、连字符)`)
    return path.join(this.dir(kind), name)
  }

  private assertKind(kind: ExtensionStorageKind): void {
    if (!this.kinds.includes(kind)) throw new ExtensionStorageError(`清单没有声明 ${kind} 类存储(声明了:${this.kinds.join(', ') || '无'})`)
  }
}
