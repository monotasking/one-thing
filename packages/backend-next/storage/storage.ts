/**
 * 存储:store 根目录与它下面每个文件的唯一入口。`Storage` 按根路径构造,由装配一步步传下去;没有全局 getter,
 * 没有模块级状态;import 这个文件不碰磁盘。
 *
 * 交出:
 * - 对象:`Storage`(路径、原子写、JSON 读写、开账本、开 blob 库)
 * - 账本:`Ledger`、`Sealed`、`LedgerOpenedRecord`、`LedgerForeignWriteError`、`LedgerCorruptError`
 * - blob:`BlobStore`
 * - 布局表:`STORE_LAYOUT`、`LayoutRow`、`LayoutPath`、`StoreKind`
 * 依赖:logging。
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Logger } from '@onething/backend-next/logging'
import { writeAtomic } from './storage-atomic-write.js'
import { BlobStore } from './storage-blob-store.js'
import { STORE_LAYOUT, layoutRow, type LayoutPath } from './storage-layout.js'
import { Ledger, type LedgerOpenOptions, type LedgerRecordShape } from './storage-ledger.js'

export { Ledger, LedgerForeignWriteError, LedgerCorruptError, parseLedgerText } from './storage-ledger.js'
export type { Sealed, LedgerOpenedRecord, LedgerRecordShape, AppendOptions } from './storage-ledger.js'
export { BlobStore } from './storage-blob-store.js'
export { STORE_LAYOUT } from './storage-layout.js'
export type { LayoutRow, LayoutPath, StoreKind } from './storage-layout.js'

export interface StorageOptions {
  /** store 根目录的绝对路径;由进程入口从 `--store` / `ONETHING_NEXT_STORE_PATH` 读一次后传进来。 */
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

  /** 建根目录与布局表里的目录;幂等。 */
  async ensureLayout(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true })
    for (const row of STORE_LAYOUT) {
      if (row.dir) await fs.mkdir(path.join(this.root, row.path), { recursive: true })
    }
  }

  /** 布局表里某一行下面的绝对路径;`path` 不在表里是类型错误。 */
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

  blobs(dir: string): BlobStore {
    return new BlobStore(dir)
  }
}
