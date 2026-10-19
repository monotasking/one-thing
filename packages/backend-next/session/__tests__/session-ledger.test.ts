import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INLINE_LIMIT_BYTES } from '@onething/contract/shapes'
import { noopLogger } from '@onething/backend-next/logging'
import { Storage } from '@onething/backend-next/storage'
import { SessionIndex } from '../session-index.js'
import { SessionLedger } from '../session-ledger.js'

let root: string
let storage: Storage
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'session-'))
  storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
})
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

async function oneTurn(ledger: SessionLedger, text = 'hi'): Promise<void> {
  await ledger.append({ type: 'session/created', data: { kind: 'chat', title: '第一场' } })
  await ledger.append({ type: 'message/user', data: { id: 'm1', branchId: 'main', content: text, attachments: [], source: 'user' } })
  await ledger.append({ type: 'run/start', data: { runId: 'r1', branchId: 'main', userMessageId: 'm1', origin: { sessionId: ledger.sessionId, messageId: 'm1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } } })
  await ledger.append({ type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: '你好', startedAt: 1, endedAt: 2 } })
  await ledger.append({ type: 'run/end', data: { runId: 'r1', outcome: 'completed' } })
}

describe('SessionLedger', () => {
  it('追加 → 关闭 → 重开 → 重折,与关闭前相等', async () => {
    const first = await SessionLedger.open(storage, 's1')
    await oneTurn(first)
    const before = await first.fold()
    await first.close()
    const second = await SessionLedger.open(storage, 's1')
    expect(await second.fold()).toEqual(before)
    expect(before.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(before.meta.title).toBe('第一场')
    await second.close()
  })

  it('超过 64KB 的正文进 blob,记录里只留引用,引用能读回原文', async () => {
    const ledger = await SessionLedger.open(storage, 's2')
    const big = 'x'.repeat(INLINE_LIMIT_BYTES + 1)
    await ledger.append({ type: 'message/user', data: { id: 'm1', branchId: 'main', content: big, attachments: [], source: 'user' } })
    const [, record] = await ledger.read()
    const content = (record as { data: { content: unknown } }).data.content as { ref: { hash: string; bytes: number } }
    expect(typeof content).toBe('object')
    expect(content.ref.bytes).toBe(big.length)
    expect((await ledger.blobs.get(content.ref.hash)).toString('utf8')).toBe(big)
    expect((await fs.stat(path.join(ledger.dir, 'ledger.jsonl'))).size).toBeLessThan(2000)
    await ledger.close()
  })
})

describe('SessionIndex', () => {
  it('每条追加后更新一行;删掉索引后 reconcile 重建一致', async () => {
    const index = await SessionIndex.load(storage)
    const ledger = await SessionLedger.open(storage, 's3', { onAppended: (info) => index.update(info) })
    await oneTurn(ledger)
    await ledger.close()
    const row = index.get('s3')
    expect(row?.meta.title).toBe('第一场')
    expect(row?.lastSeq).toBe(6)
    expect(row?.byteLength).toBe(ledger.byteLength)

    await fs.rm(storage.pathOf('sessions-index.json'))
    const rebuilt = await SessionIndex.load(storage)
    expect(rebuilt.get('s3')).toBeNull()
    expect(await rebuilt.reconcile()).toBe(1)
    expect(rebuilt.get('s3')).toEqual(row)
    expect(rebuilt.list().map((r) => r.meta.id)).toEqual(['s3'])
  })

  it('append 之后、写索引之前被杀:重启 reconcile 只重扫对不上的那一本', async () => {
    const index = await SessionIndex.load(storage)
    const a = await SessionLedger.open(storage, 'a', { onAppended: (info) => index.update(info) })
    await oneTurn(a)
    await a.close()

    const b = await SessionLedger.open(storage, 'b')
    await oneTurn(b, 'late')
    await b.close()
    const restarted = await SessionIndex.load(storage)
    expect(restarted.get('b')).toBeNull()
    expect(await restarted.reconcile()).toBe(1)
    expect(restarted.get('a')).toEqual(index.get('a'))
    expect(restarted.get('b')?.lastSeq).toBe(6)
    expect(restarted.get('b')?.meta.title).toBe('第一场')
  })
})
