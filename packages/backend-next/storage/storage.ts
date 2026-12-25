import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ExtensionStorageKind } from '@onething/contract/extension-manifest'
import type { Logger } from '@onething/backend-next/logging'
import { writeAtomic } from './storage-atomic-write.js'
import { BlobStore } from './storage-blob-store.js'
import { STORE_LAYOUT, layoutRow, type LayoutPath } from './storage-layout.js'
import { ExtensionStorageError, ExtensionStorageSpace, type StorageGate } from './storage-extension-space.js'
import { Ledger, type LedgerOpenOptions, type LedgerRecordShape, type OpenedLedger } from './storage-ledger.js'

export { Ledger, LedgerForeignWriteError, LedgerCorruptError, parseLedgerText } from './storage-ledger.js'
export type { Sealed, LedgerOpenedRecord, LedgerRecordShape, AppendOptions, OpenedLedger } from './storage-ledger.js'
export { BlobStore } from './storage-blob-store.js'
export { ExtensionStorageSpace, ExtensionStorageError, STORAGE_ENTRY_NAME_PATTERN } from './storage-extension-space.js'
export type { StorageGate } from './storage-extension-space.js'
export { STORE_LAYOUT } from './storage-layout.js'
export type { LayoutRow, LayoutPath, StoreKind } from './storage-layout.js'

export interface StorageOptions {

  readonly root: string
  readonly log: Logger
  readonly now?: () => number
}

export class Storage {
  readonly root: string
  readonly log: Logger
  private readonly now: () => number

  constructor(options: StorageOptions) {
    this.root = path.resolve(options.root)
    this.log = options.log.child('storage')
    this.now = options.now ?? Date.now
  }

  async ensureLayout(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true })
    for (const row of STORE_LAYOUT) {
      if (row.dir) await fs.mkdir(path.join(this.root, row.path), { recursive: true })
    }
  }

  pathOf(layoutPath: LayoutPath, ...segments: string[]): string {
    layoutRow(layoutPath)
    return path.join(this.root, layoutPath, ...segments)
  }

  async writeAtomic(absolutePath: string, bytes: string | Uint8Array): Promise<void> {
    await writeAtomic(absolutePath, bytes)
  }

  async readJson<T>(absolutePath: string): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(absolutePath, 'utf8')) as T
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async writeJson(absolutePath: string, value: unknown): Promise<void> {
    await writeAtomic(absolutePath, `${JSON.stringify(value, null, 2)}\n`)
  }

  openLedger<R extends LedgerRecordShape>(file: string, options: Omit<LedgerOpenOptions, 'log' | 'now'>): Promise<Ledger<R>> {
    return Ledger.open<R>(file, { ...options, log: this.log.child('ledger'), now: this.now })
  }

  openLedgerWithRecords<R extends LedgerRecordShape>(file: string, options: Omit<LedgerOpenOptions, 'log' | 'now'>): Promise<OpenedLedger<R>> {
    return Ledger.openWithRecords<R>(file, { ...options, log: this.log.child('ledger'), now: this.now })
  }

  blobs(dir: string): BlobStore {
    return new BlobStore(dir)
  }

  extensionSpace(extensionId: string, kinds: readonly ExtensionStorageKind[]): ExtensionStorageSpace {
    const placed = kinds.includes('placed')
    if (placed && STORE_LAYOUT.some((row) => row.path === extensionId)) throw new ExtensionStorageError(`扩展 ${extensionId} 不能用 placed 类存储:store 里已经有同名的 ${extensionId}`)
    return new ExtensionStorageSpace(this.pathOf('ext', extensionId), kinds, undefined, placed ? path.join(this.root, extensionId) : null)
  }

  extensionSpaceIn(spaceId: string, extensionId: string, kinds: readonly ExtensionStorageKind[], gate: StorageGate): ExtensionStorageSpace {
    return new ExtensionStorageSpace(this.pathOf('spaces', spaceId, 'ext', extensionId), kinds, gate)
  }
}
