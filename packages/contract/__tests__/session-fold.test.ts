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

describe('每次请求的读点(readThrough)', () => {
  const readsOf = (records: readonly SealedSessionRecord[]) => Object.fromEntries(foldAll('t', records).messages.flatMap((m) => (m.role === 'assistant' ? [[m.id, m.readThrough]] : [])))

  it('request/recipe 带的 readThrough 按请求号折进那一轮(steering-read 金样);用户消息上不记插话的任何东西', () => {
    expect(readsOf(readLedger('steering-read'))).toEqual({ r1: [4, 8], r2: [14, 20, 24], r3: [30] })
    for (const message of foldAll('t', readLedger('steering-read')).messages) if (message.role === 'user') expect(Object.keys(message)).not.toContain('steeredInto')
  })

  it('老账本的配方没有这一格:读点取配方自己的序号减一(steering 金样);一次请求都没发的一轮是空表', () => {
    expect(readsOf(readLedger('steering'))).toEqual({ r1: [4, 8], r2: [14, 19] })
    expect(readsOf(readLedger('steering').filter((r) => r.seq <= 4))).toEqual({ r1: [] })
  })

  it('只换那一轮:落一条配方,别的消息对象原样', () => {
    const records = readLedger('steering-read')
    const at = records.findIndex((r) => r.type === 'request/recipe' && r.data.runId === 'r2' && r.data.requestIndex === 1)
    const before = foldAll('t', records.slice(0, at))
    const after = fold(before, records[at])
    const index = after.messages.findIndex((m) => m.id === 'r2')
    after.messages.forEach((message, i) => (i === index ? expect(message).not.toBe(before.messages[i]) : expect(message).toBe(before.messages[i])))
    expect(after.messages[index]).toMatchObject({ readThrough: [14, 20], requests: 2 })
  })
})

describe('收场原因(finish)', () => {
  const assistantOf = (records: readonly SealedSessionRecord[]) => foldAll('t', records).messages.find((m) => m.role === 'assistant')

  it('还没有应答时缺席;每来一条 request/response 换成它的 finish,一轮多次请求以最后一次为准', () => {
    const records = readLedger('basic-turn')
    const response = records.find((r) => r.type === 'request/response')
    if (response?.type !== 'request/response') throw new Error('夹具里应当有 request/response')
    expect(assistantOf(records.filter((r) => r.seq < response.seq))).not.toHaveProperty('finish')
    expect(assistantOf(records)).toMatchObject({ finish: 'stop' })
    const first = { ...response, data: { ...response.data, finish: 'tool_calls' as const } }
    const last = { ...response, seq: response.seq + 0.5, data: { ...response.data, requestIndex: 1, finish: 'length' as const } }
    const twice = records.flatMap((r) => (r === response ? [first, last] : [r]))
    expect(assistantOf(twice)).toMatchObject({ finish: 'length', requests: 2 })
  })
})

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}
