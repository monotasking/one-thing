import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { INBOX_LEDGER_VERSION, INBOX_RECORD_TYPES, type InboxRecord, type SealedInboxRecord } from '../inbox-records.js'
import { JOB_LEDGER_VERSION, JOB_NODE_KINDS, JOB_RECORD_TYPES, type JobRecord, type SealedJobRecord } from '../job-records.js'

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../__fixtures__')

function readAll<R>(dir: string): R[][] {
  const base = path.join(fixtures, dir)
  return readdirSync(base).filter((n) => n.endsWith('.jsonl')).map((n) => readFileSync(path.join(base, n), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as R))
}

function expectSealed(records: readonly { seq: number; time: number; type: string }[], types: readonly string[], opened: Record<string, unknown>): void {
  expect(records.map((r) => r.seq)).toEqual(records.map((_r, i) => i + 1))
  for (let i = 1; i < records.length; i++) expect(records[i].time).toBeGreaterThanOrEqual(records[i - 1].time)
  expect(records[0]).toMatchObject({ type: 'ledger/opened', data: opened })
  for (const record of records) expect(types).toContain(record.type)
}

describe('收件账本与 Job 账本的记录形状(S2-a 之前只定形状、留金样)', () => {
  it('收件金样:seq 连续、时间不倒退、第一条是本账的 ledger/opened、每种类型都出现过', () => {
    const ledgers = readAll<SealedInboxRecord>('inbox-v1')
    expect(ledgers.length).toBeGreaterThan(0)
    for (const records of ledgers) expectSealed(records, INBOX_RECORD_TYPES, { ledger: 'inbox', version: INBOX_LEDGER_VERSION })
    const seen = new Set(ledgers.flat().map((r) => r.type))
    expect(INBOX_RECORD_TYPES.filter((type) => !seen.has(type))).toEqual([])
    const sample: InboxRecord = { type: 'event/received', data: { id: 'e', source: 'wechat', kind: 'message', payload: null, receivedAt: 1 } }
    expect(sample.type).toBe('event/received')
  })

  it('Job 金样:同上;node-started 的 run 节点带预先铸好的 runId、wait 节点 runId 为空;woke 带收件游标', () => {
    const ledgers = readAll<SealedJobRecord>('job-v1')
    expect(ledgers.length).toBeGreaterThan(0)
    for (const records of ledgers) {
      expectSealed(records, JOB_RECORD_TYPES, { ledger: 'job', version: JOB_LEDGER_VERSION })
      for (const record of records) {
        if (record.type !== 'job/node-started') continue
        expect(JOB_NODE_KINDS).toContain(record.data.kind)
        if (record.data.kind === 'run') expect(record.data.runId).toEqual(expect.any(String))
        if (record.data.kind === 'wait') expect(record.data.runId).toBeNull()
      }
      const woke = records.find((r) => r.type === 'job/woke')
      expect(woke?.type === 'job/woke' ? woke.data.inboxSeq : null).toBe(2)
    }
    const seen = new Set(ledgers.flat().map((r) => r.type))
    expect(JOB_RECORD_TYPES.filter((type) => !seen.has(type))).toEqual([])
    const sample: JobRecord = { type: 'job/waiting', data: { nodeId: 'n', on: { kind: 'confirm' } } }
    expect(sample.type).toBe('job/waiting')
  })
})
