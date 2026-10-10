/**
 * 通用账本 `Ledger<R>`:一个只追加的 JSONL 文件,每行一条带序号的记录。会话、收件、Job 三本账共用它。
 *
 * 它负责:打开(不存在就建并写第一条 `ledger/opened`)、读时截掉不完整的尾行、编 `seq`、盖 `time`、追加前核对
 * 文件长度抓外来写者、按要求 fsync、单写者队列。它不认识记录的含义,不折账。
 *
 * 不变量(测试 `storage-ledger.test.ts` 守着):`seq` 从 1 起连续;第一条永远是 `ledger/opened`;追加成功后
 * `byteLength` 等于文件长度;尾行被截后下一次追加的 `seq` 仍然连续。
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Logger } from '@onething/backend-next/logging'
import { fsyncDir } from './storage-atomic-write.js'

/** 任何账本记录的最小形状:类型名 + 载荷。 */
export interface LedgerRecordShape {
  readonly type: string
  readonly data: unknown
}

/** 账本盖上去的两格。 */
export type Sealed<R> = R & { readonly seq: number; readonly time: number }

/** 每本账的第一条记录:版本号与这是哪种账。 */
export interface LedgerOpenedRecord {
  readonly type: 'ledger/opened'
  readonly data: { readonly ledger: string; readonly version: number; readonly id: string }
}

/**
 * 把账本文件的文本切成记录:只认以换行结尾且能解析的行;第一行不合法或遇到不合法的行就停。
 * `goodLength` 是最后一条完整记录结束处的字节偏移,截尾用它。不开文件、不改文件,派生索引重扫也用它。
 */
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
  /** 账本种类名,写进 `ledger/opened`,如 `session`。 */
  readonly ledger: string
  /** 这种账本当前的版本号。打开旧版本不报错,由折账入口升格。 */
  readonly version: number
  /** 这本账的 id(会话 id、Job id)。 */
  readonly id: string
  /** 时钟:测试里注入假的。 */
  readonly now?: () => number
  readonly log: Logger
}

export interface AppendOptions {
  /** 要不要 fsync。流式块不要;`run/end`、权限应答、退出时要。 */
  readonly durable?: boolean
}

export class Ledger<R extends LedgerRecordShape> {
  /** 打开后文件的长度,每次追加后更新;追加前与 fstat 比对。 */
  private byteLength = 0
  private lastSeq = 0
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false

  private constructor(
    readonly file: string,
    private readonly handle: fs.FileHandle,
    readonly version: number,
    private readonly now: () => number,
    private readonly log: Logger,
  ) {}

  /** 打开或新建。新建时写第一条 `ledger/opened` 并 fsync 文件与目录。 */
  static async open<R extends LedgerRecordShape>(file: string, options: LedgerOpenOptions): Promise<Ledger<R>> {
    const now = options.now ?? Date.now
    await fs.mkdir(path.dirname(file), { recursive: true })
    const existed = await fs.stat(file).then(() => true, () => false)
    const handle = await fs.open(file, 'a+', 0o600)
    const ledger = new Ledger<R>(file, handle, options.version, now, options.log)
    try {
      if (!existed) {
        const opened: LedgerOpenedRecord = { type: 'ledger/opened', data: { ledger: options.ledger, version: options.version, id: options.id } }
        await ledger.writeLine(opened as unknown as R, true)
        await fsyncDir(path.dirname(file))
        return ledger
      }
      await ledger.recover()
      return ledger
    } catch (err) {
      await handle.close()
      throw err
    }
  }

  /** 已有文件:扫一遍拿到 `lastSeq` 与长度;最后一行不完整就截掉并记一条日志。 */
  private async recover(): Promise<void> {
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
  }

  get seq(): number {
    return this.lastSeq
  }

  get length(): number {
    return this.byteLength
  }

  /** 追加一条,返回它的 `seq`。同一本账的追加串行;写失败抛。 */
  async append(record: R, options: AppendOptions = {}): Promise<number> {
    return (await this.appendSealed(record, options)).seq
  }

  /** 同 `append`,但返回盖了 `seq` 与 `time` 的整条记录(索引与事件流要它,免得再读一次文件)。 */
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
    return sealed
  }

  /** 从头(或某个 `seq` 之后)读记录。读整个文件,够 S0 用;大账本的分段读等有了真数字再做。 */
  async read(options: { after?: number } = {}): Promise<Sealed<R>[]> {
    const after = options.after ?? 0
    const { records } = parseLedgerText(await fs.readFile(this.file, 'utf8'))
    return (records as Sealed<R>[]).filter((record) => record.seq > after)
  }

  /** 把已写的字节刷到磁盘(退出前调)。 */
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
