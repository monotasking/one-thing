import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noopLogger } from '@onething/backend-next/logging'
import { Ledger, LedgerCorruptError, LedgerForeignWriteError, parseLedgerText } from '../storage-ledger.js'

type Rec = { type: 'ledger/opened' | 'a' | 'b'; data: unknown }

let dir: string
let clock = 1000
const now = () => clock++
const open = (file = path.join(dir, 'ledger.jsonl')) => Ledger.open<Rec>(file, { ledger: 'test', version: 1, id: 't', now, log: noopLogger })

beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ledger-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('Ledger<R>', () => {
  it('新建:第一条是 ledger/opened,seq 从 1 起连续,长度等于文件长度', async () => {
    const ledger = await open()
    expect(ledger.seq).toBe(1)
    expect(await ledger.append({ type: 'a', data: 1 })).toBe(2)
    expect(await ledger.append({ type: 'b', data: { x: '中' } }, { durable: true })).toBe(3)
    const records = await ledger.read()
    expect(records.map((r) => r.type)).toEqual(['ledger/opened', 'a', 'b'])
    expect(records[0].data).toEqual({ ledger: 'test', version: 1, id: 't' })
    expect(records.map((r) => r.seq)).toEqual([1, 2, 3])
    expect((await fs.stat(ledger.file)).size).toBe(ledger.length)
    await ledger.close()
  })

  it('重开:lastSeq 与长度照旧,继续追加 seq 连续', async () => {
    const first = await open()
    await first.append({ type: 'a', data: 1 })
    await first.close()
    const second = await open()
    expect(second.seq).toBe(2)
    expect(await second.append({ type: 'a', data: 2 })).toBe(3)
    expect((await second.read({ after: 2 })).map((r) => r.seq)).toEqual([3])
    await second.close()
  })

  it('尾行不完整:重开时截掉、记一条日志,下一条 seq 仍连续', async () => {
    const first = await open()
    await first.append({ type: 'a', data: 1 })
    await first.close()
    await fs.appendFile(first.file, '{"seq":3,"time":1,"type":"a","da')
    const warnings: string[] = []
    const log = { ...noopLogger, warn: (msg: string) => { warnings.push(msg) }, child: () => log }
    const second = await Ledger.open<Rec>(first.file, { ledger: 'test', version: 1, id: 't', now, log })
    expect(warnings).toEqual(['ledger tail truncated'])
    expect(second.seq).toBe(2)
    expect(await second.append({ type: 'a', data: 3 })).toBe(3)
    expect((await second.read()).map((r) => r.seq)).toEqual([1, 2, 3])
    await second.close()
  })

  it('外来写者:别的进程写过之后追加抛 LedgerForeignWriteError', async () => {
    const ledger = await open()
    await fs.appendFile(ledger.file, '{"seq":2,"time":1,"type":"a","data":0}\n')
    await expect(ledger.append({ type: 'a', data: 1 })).rejects.toBeInstanceOf(LedgerForeignWriteError)
    await ledger.close()
  })

  it('第一条不是 ledger/opened 算损坏', async () => {
    const file = path.join(dir, 'bad.jsonl')
    await fs.writeFile(file, '{"seq":1,"time":1,"type":"a","data":0}\n')
    await expect(open(file)).rejects.toBeInstanceOf(LedgerCorruptError)
  })

  it('追加串行:并发 append 的 seq 不重不漏', async () => {
    const ledger = await open()
    const seqs = await Promise.all(Array.from({ length: 50 }, (_, i) => ledger.append({ type: 'a', data: i })))
    expect(seqs).toEqual(Array.from({ length: 50 }, (_, i) => i + 2))
    await ledger.close()
  })

  it('parseLedgerText:只认完整的行,goodLength 落在最后一条完整记录之后', () => {
    const text = '{"seq":1,"time":1,"type":"ledger/opened","data":{}}\n{"seq":2,"time":1,"type":"a","data":"中文"}\n{"seq":3'
    const { records, goodLength } = parseLedgerText(text)
    expect(records.map((r) => r.seq)).toEqual([1, 2])
    expect(goodLength).toBe(Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1), 'utf8'))
  })
})
