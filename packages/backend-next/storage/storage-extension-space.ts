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

export class ExtensionStorageSpace {
  constructor(private readonly root: string, private readonly kinds: readonly ExtensionStorageKind[]) {}

  dir(kind: ExtensionStorageKind): string {
    this.assertKind(kind)
    return path.join(this.root, kind)
  }

  async readJson<T>(kind: ExtensionStorageKind, name: string): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(this.fileOf(kind, name), 'utf8')) as T
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async writeJson(kind: ExtensionStorageKind, name: string, value: unknown): Promise<void> {
    await writeAtomic(this.fileOf(kind, name), `${JSON.stringify(value, null, 2)}\n`)
  }

  async remove(kind: ExtensionStorageKind, name: string): Promise<void> {
    await fs.rm(this.fileOf(kind, name), { force: true })
  }

  async list(kind: ExtensionStorageKind): Promise<string[]> {
    try {
      return (await fs.readdir(this.dir(kind))).filter((name) => STORAGE_ENTRY_NAME_PATTERN.test(name)).sort()
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
  }

  private fileOf(kind: ExtensionStorageKind, name: string): string {
    if (!STORAGE_ENTRY_NAME_PATTERN.test(name)) throw new ExtensionStorageError(`存储条目名不合法:${name}(字母数字开头,只许字母、数字、点、下划线、连字符)`)
    return path.join(this.dir(kind), name)
  }

  private assertKind(kind: ExtensionStorageKind): void {
    if (!this.kinds.includes(kind)) throw new ExtensionStorageError(`清单没有声明 ${kind} 类存储(声明了:${this.kinds.join(', ') || '无'})`)
  }
}
