import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { emptyFold, fold, foldAll, type ExtFold } from '../session-fold.js'
import { SESSION_RECORD_TYPES, type SealedSessionRecord } from '../session-records.js'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../__fixtures__/ledger-v1')
const scenarios = readdirSync(dir).filter((n) => n.endsWith('.jsonl')).map((n) => n.replace(/\.jsonl$/, ''))

function readLedger(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(dir, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as SealedSessionRecord)
}

const extFolds: Record<string, ExtFold> = { goal: (state, record) => ({ ...((state as object | undefined) ?? {}), ...(record.data as object) }) }

describe('折账金样', () => {
  for (const name of scenarios) {
    it(`${name}:整本折一遍等于金样`, () => {
      const records = readLedger(name)
      const id = (records[0].data as { id: string }).id
      const expected = JSON.parse(readFileSync(path.join(dir, `${name}.fold.json`), 'utf8'))
      expect(foldAll(id, records, { extFolds })).toEqual(expected)
    })
  }

  it('每种核心记录类型至少出现在一份夹具里', () => {
    const seen = new Set(scenarios.flatMap((name) => readLedger(name).map((r) => r.type)))
    const missing = SESSION_RECORD_TYPES.filter((type) => !seen.has(type))
    expect(missing).toEqual([])
  })

  it('增量折一条 = 全量折到那一条:同一个函数,顺手证一下', () => {
    const records = readLedger('tool-and-permission')
    let state = emptyFold('tool')
    records.forEach((record, index) => {
      state = fold(state, record)
      expect(state).toEqual(foldAll('tool', records.slice(0, index + 1)))
    })
  })

  it('未知类型跳过只更新 lastSeq;ext 记录没登记折法就原样堆成数组', () => {
    const state = foldAll('x', readLedger('ext-and-unknown'))
    expect(state.lastSeq).toBe(6)
    expect(Object.keys(state.ext)).toEqual(['goal', 'pet'])
    expect(state.ext.goal).toHaveLength(2)
    expect(state.messages).toEqual([])
  })

  it('permission/answered 带 always:折出的权限多一格 always: true(放行并让工具记住);不带的没有这一格', () => {
    const records = readLedger('tool-and-permission')
    const answered = records.find((r) => r.type === 'permission/answered')
    if (answered?.type !== 'permission/answered') throw new Error('夹具里应当有 permission/answered')
    const plain = foldAll('tool', records).permissions.find((p) => p.requestId === answered.data.requestId)
    const always = foldAll('tool', records.map((r) => (r === answered ? { ...answered, data: { ...answered.data, decision: 'allow' as const, always: true as const } } : r))).permissions.find((p) => p.requestId === answered.data.requestId)
    expect(plain).not.toHaveProperty('always')
    expect(always).toMatchObject({ decision: 'allow', always: true })
  })

  it('空间:session/created 带 spaceId 折出那个空间;没有这一格的旧记录(全部金样夹具都是)折成缺省空间 default,还没建的会话也是 default', () => {
    const created = readLedger('basic-turn').find((r) => r.type === 'session/created')
    if (created?.type !== 'session/created') throw new Error('夹具里应当有 session/created')
    expect(created.data).not.toHaveProperty('spaceId')
    expect(foldAll('basic', [created]).meta.spaceId).toBe('default')
    expect(foldAll('basic', [{ ...created, data: { ...created.data, spaceId: 'work' } }]).meta.spaceId).toBe('work')
    expect(emptyFold('x').meta.spaceId).toBe('default')
    for (const name of scenarios) expect(foldAll(name, readLedger(name)).meta.spaceId, name).toBe('default')
  })

  it('不改输入:冻结的旧状态折一条不抛,旧状态原样', () => {
    const records = readLedger('basic-turn')
    const frozen = deepFreeze(foldAll('basic', records.slice(0, 4)))
    const snapshot = JSON.stringify(frozen)
    const next = fold(frozen, records[4])
    expect(JSON.stringify(frozen)).toBe(snapshot)
    expect(next).not.toBe(frozen)
  })
})

describe('插话并进哪一次请求(steeredInto)', () => {
  const steeredOf = (records: readonly SealedSessionRecord[]) => Object.fromEntries(foldAll('steer', records).messages.flatMap((m) => (m.role === 'user' ? [[m.id, m.steeredInto ?? null]] : [])))

  it('steering 金样:一轮跑着时同来源的话记成「并进这一轮下一次请求」;两句并进同一次;一轮自己的那句与中止前没等到下一次请求的那句不记', () => {
    expect(steeredOf(readLedger('steering'))).toEqual({
      m1: null,
      m2: { runId: 'r1', requestIndex: 1 },
      m3: null,
      m4: { runId: 'r2', requestIndex: 1 },
      m5: { runId: 'r2', requestIndex: 1 },
      m6: null,
    })
  })

  it('记在第一次带上它的那次请求上,之后的请求不改;别的分支、排队的(queuedFor)、在 run/start 之前就落账的都不记', () => {
    const base = readLedger('steering').slice(0, 4)
    const more = (from: number, rest: Array<{ type: string; data: Record<string, unknown> }>) => rest.map((r, i) => ({ ...r, seq: from + i, time: 7000 + i }) as SealedSessionRecord)
    const recipe = (requestIndex: number) => ({ type: 'request/recipe', data: { runId: 'r1', requestIndex, providerId: 'fake', modelId: 'fake-1', systemHash: 's', messages: [], environmentHash: 'e' } })
    const user = (id: string, extra: Record<string, unknown> = {}) => ({ type: 'message/user', data: { id, branchId: 'main', content: id, attachments: [], source: 'user', ...extra } })
    const records = [
      ...base.slice(0, 3),
      ...more(4, [user('before')]),
      { ...base[3], seq: 5 },
      ...more(6, [
        recipe(0),
        user('same'),
        user('queued', { queuedFor: 'r-next' }),
        { type: 'branch/created', data: { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm1' } },
        user('other-branch', { branchId: 'b1' }),
        recipe(1),
        recipe(2),
      ]),
    ]
    expect(steeredOf(records)).toEqual({ m1: null, before: null, same: { runId: 'r1', requestIndex: 1 }, queued: null, 'other-branch': null })
  })

  it('只换被记上的那几条:别的消息对象原样', () => {
    const records = readLedger('steering')
    const at = records.findIndex((r) => r.type === 'request/recipe' && (r.data as { requestIndex: number }).requestIndex === 1)
    const before = foldAll('steer', records.slice(0, at))
    const after = fold(before, records[at])
    expect(after.messages[0]).toBe(before.messages[0])
    expect(after.messages[2]).not.toBe(before.messages[2])
    expect(after.messages[2]).toMatchObject({ id: 'm2', steeredInto: { runId: 'r1', requestIndex: 1 } })
  })
})

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}
