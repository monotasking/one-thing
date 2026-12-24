import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMPACTED_MESSAGE_ID_PREFIX } from '@onething/contract/stages'
import { VIEW_FIXTURES, composedNames, ledgerNames, readLedger, systemOf, viewOf } from '../../../../scripts/next-gate/view-goldens.js'

describe('模型视图金样(账本 → 模型看到的消息列表)', () => {
  for (const name of ledgerNames()) {
    it(`${name}:整本折出来的视图逐字等于金样`, () => {
      const expected = JSON.parse(readFileSync(path.join(VIEW_FIXTURES, `${name}.view.json`), 'utf8'))
      expect(viewOf(name)).toEqual(expected)
    })
  }

  it('compact-branch-meta:压缩那条消息的 id 是 COMPACTED_MESSAGE_ID_PREFIX + 记录的 seq,正文原样是账本里的 summary,核心不加标签', () => {
    const summary = readLedger('compact-branch-meta').flatMap((record) => (record.type === 'session/compacted' ? [record] : []))[0]
    expect(viewOf('compact-branch-meta')[0]).toEqual({ id: `${COMPACTED_MESSAGE_ID_PREFIX}${summary.seq}`, role: 'user', content: [{ kind: 'text', text: summary.data.summary }] })
  })

  it('每本账本夹具都有一份视图金样,反过来也是', () => {
    const views = readdirSync(VIEW_FIXTURES).filter((n) => n.endsWith('.view.json')).map((n) => n.replace(/\.view\.json$/, '')).sort()
    expect(views).toEqual(ledgerNames())
  })
})

describe('系统提示金样(环境的段 + 常驻工具面 → 模型看到的系统提示)', () => {
  for (const name of composedNames()) {
    it(`${name}:组出来的系统提示与各段来历逐字等于金样`, () => {
      const expected = JSON.parse(readFileSync(path.join(VIEW_FIXTURES, `${name}.system.json`), 'utf8'))
      expect(systemOf(name)).toEqual(expected)
    })
  }

  it('每个组合用例都有一份系统提示金样,反过来也是;用例的账本夹具存在', () => {
    const systems = readdirSync(VIEW_FIXTURES).filter((n) => n.endsWith('.system.json')).map((n) => n.replace(/\.system\.json$/, '')).sort()
    expect(systems).toEqual(composedNames())
    for (const name of composedNames()) expect(ledgerNames()).toContain(name)
  })

  it('coding-tools:面上三只工具的用法合成 tools 一段,排在 agent 段之后、project 段之前,每只一小节、按 id 排', () => {
    const golden = JSON.parse(readFileSync(path.join(VIEW_FIXTURES, 'coding-tools.system.json'), 'utf8')) as { system: string; attribution: { system: { name: string; text: string }[] } }
    expect(golden.attribution.system.map((s) => s.name)).toEqual(['agent', 'tools', 'project'])
    const usage = golden.attribution.system[1].text
    expect(usage.startsWith('<tool-usage>\n[bash]\n')).toBe(true)
    expect(usage.endsWith('\n</tool-usage>')).toBe(true)
    expect([...usage.matchAll(/^\[(\w+)\]$/gm)].map((m) => m[1])).toEqual(['bash', 'edit', 'read', 'write'])
    expect(golden.system).toBe(golden.attribution.system.map((s) => s.text).join('\n\n'))
  })
})
