/**
 * 金样:`__fixtures__/ledger-v1/<场景>.jsonl` 是手写的账本,`<场景>.fold.json` 是它该折出来的样子。
 * 改了折账规则就得改金样,diff 里一眼看见「哪条记录折出来的东西变了」。另外断言:每种核心记录类型至少出现在
 * 一份夹具里(映射用例齐全)、未知类型跳过、ext 记录进不透明节点、输入状态不被改。
 */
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

/** 金样生成时用的 goal 折法:把每条记录的 data 合进一个对象。 */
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

  it('不改输入:冻结的旧状态折一条不抛,旧状态原样', () => {
    const records = readLedger('basic-turn')
    const frozen = deepFreeze(foldAll('basic', records.slice(0, 4)))
    const snapshot = JSON.stringify(frozen)
    const next = fold(frozen, records[4])
    expect(JSON.stringify(frozen)).toBe(snapshot)
    expect(next).not.toBe(frozen)
  })
})

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}
