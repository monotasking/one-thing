import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Logger } from '@onething/backend-next/logging'
import { fsyncDir } from './storage-atomic-write.js'

export interface LedgerRecordShape {
  readonly type: string
  readonly data: unknown
}

export type Sealed<R> = R & { readonly seq: number; readonly time: number }

export interface LedgerOpenedRecord {
  readonly type: 'ledger/opened'
  readonly data: { readonly ledger: string; readonly version: number; readonly id?: string }
}

export function parseLedgerText(text: string): { records: Sealed<LedgerRecordShape>[]; goodLength: number } {
  const records: Sealed<LedgerRecordShape>[] = []
  let cursor = 0
  let goodLength = 0
  while (cursor < text.length) {
    const newline = text.indexOf('\n', cursor)
    if (newline < 0) break
    let parsed: Sealed<LedgerRecordShape>
    try {
      parsed = JSON.parse(text.slice(cursor, newline)) as Sealed<LedgerRecordShape>
    } catch {
      break
    }
    records.push(parsed)
    goodLength += Buffer.byteLength(text.slice(cursor, newline + 1), 'utf8')
    cursor = newline + 1
  }
  return { records, goodLength }
}

export class LedgerForeignWriteError extends Error {
  constructor(file: string, expected: number, actual: number) {
    super(`账本被别的写者改过:${file} 期望长度 ${expected},实际 ${actual}`)
    this.name = 'LedgerForeignWriteError'
  }
}

export class LedgerCorruptError extends Error {
  constructor(file: string, detail: string) {
    super(`账本损坏:${file}:${detail}`)
    this.name = 'LedgerCorruptError'
  }
}

export interface LedgerOpenOptions {

  readonly ledger: string

  readonly version: number

  readonly id?: string

  readonly now?: () => number
  readonly log: Logger

  readonly tail?: number
}

export interface OpenedLedger<R extends LedgerRecordShape> {
  readonly ledger: Ledger<R>
  readonly records: Sealed<R>[]
}

export interface AppendOptions {

  readonly durable?: boolean
}

export class Ledger<R extends LedgerRecordShape> {

  private byteLength = 0
  private lastSeq = 0
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false
  private recent: Sealed<R>[] = []

  private constructor(
    readonly file: string,
    private readonly handle: fs.FileHandle,
    readonly version: number,
    private readonly now: () => number,
    private readonly log: Logger,
    private readonly tail: number,
  ) {}

  static async open<R extends LedgerRecordShape>(file: string, options: LedgerOpenOptions): Promise<Ledger<R>> {
    return (await Ledger.openWithRecords<R>(file, options)).ledger
  }

  static async openWithRecords<R extends LedgerRecordShape>(file: string, options: LedgerOpenOptions): Promise<OpenedLedger<R>> {
    const now = options.now ?? Date.now
    await fs.mkdir(path.dirname(file), { recursive: true })
    const existed = await fs.stat(file).then(() => true, () => false)
    const handle = await fs.open(file, 'a+', 0o600)
    const ledger = new Ledger<R>(file, handle, options.version, now, options.log, options.tail ?? 0)
    try {
      if (!existed) {
        const opened: LedgerOpenedRecord = { type: 'ledger/opened', data: { ledger: options.ledger, version: options.version, ...(options.id === undefined ? {} : { id: options.id }) } }
        const sealed = await ledger.writeLine(opened as unknown as R, true)
        await fsyncDir(path.dirname(file))
        return { ledger, records: [sealed] }
      }
      return { ledger, records: await ledger.recover() }
    } catch (err) {
      await handle.close()
      throw err
    }
  }

  private async recover(): Promise<Sealed<R>[]> {
    const text = await this.handle.readFile({ encoding: 'utf8' })
    const { records, goodLength } = parseLedgerText(text)
    if (records.length === 0) throw new LedgerCorruptError(this.file, '文件存在但没有一条完整记录')
    if (records[0].type !== 'ledger/opened') throw new LedgerCorruptError(this.file, '第一条不是 ledger/opened')
    records.forEach((record, index) => {
      if (record.seq !== index + 1) throw new LedgerCorruptError(this.file, `seq 不连续:第 ${index + 1} 条的 seq 是 ${record.seq}`)
    })
    const actualLength = (await this.handle.stat()).size
    if (goodLength !== actualLength) {
      await this.handle.truncate(goodLength)
      this.log.warn('ledger tail truncated', { file: this.file, from: actualLength, to: goodLength })
    }
    this.byteLength = goodLength
    this.lastSeq = records[records.length - 1].seq
    const sealed = records as Sealed<R>[]
    this.recent = this.tail > 0 ? sealed.slice(-this.tail) : []
    return sealed
  }

  get seq(): number {
    return this.lastSeq
  }

  get length(): number {
    return this.byteLength
  }

  async append(record: R, options: AppendOptions = {}): Promise<number> {
    return (await this.appendSealed(record, options)).seq
  }

  appendSealed(record: R, options: AppendOptions = {}): Promise<Sealed<R>> {
    const task = this.queue.then(async () => {
      if (this.closed) throw new Error(`账本已关闭:${this.file}`)
      const actual = (await this.handle.stat()).size
      if (actual !== this.byteLength) throw new LedgerForeignWriteError(this.file, this.byteLength, actual)
      return this.writeLine(record, options.durable === true)
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  private async writeLine(record: R, durable: boolean): Promise<Sealed<R>> {
    const seq = this.lastSeq + 1
    const sealed: Sealed<R> = { seq, time: this.now(), ...record }
    const line = `${JSON.stringify(sealed)}\n`
    const bytes = Buffer.from(line, 'utf8')
    await this.handle.write(bytes, 0, bytes.length, this.byteLength)
    if (durable) await this.handle.datasync()
    this.byteLength += bytes.length
    this.lastSeq = seq
    if (this.tail > 0) {
      this.recent.push(sealed)
      if (this.recent.length > this.tail) this.recent.shift()
    }
    return sealed
  }

  recentRecords(): Sealed<R>[] {
    return this.recent.slice()
  }

  async read(options: { after?: number } = {}): Promise<Sealed<R>[]> {
    const after = options.after ?? 0
    const first = this.recent[0]
    if (first !== undefined && after >= first.seq - 1) return this.recent.filter((record) => record.seq > after)
    const { records } = parseLedgerText(await fs.readFile(this.file, 'utf8'))
    return (records as Sealed<R>[]).filter((record) => record.seq > after)
  }

  async flush(): Promise<void> {
    await this.queue
    await this.handle.datasync()
  }

  async close(): Promise<void> {
    if (this.closed) return
    await this.queue
    this.closed = true
    await this.handle.datasync()
    await this.handle.close()
  }
}
