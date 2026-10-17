import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENCODE_FIXTURES, encodeRequest, ledgerNames } from '../../../../scripts/next-gate/view-goldens.js'

describe('编码金样(模型看到的消息列表 → 两家的请求体)', () => {
  for (const name of ledgerNames()) {
    it(`${name}:OpenAI Chat 与 Anthropic Messages 的请求体逐字等于金样`, async () => {
      const encoded = await encodeRequest(name)
      expect(encoded.openai).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.openai.json`), 'utf8')))
      expect(encoded.anthropic).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.anthropic.json`), 'utf8')))
    })
  }

  it('coding-tools:两家的 tools 字段是面上三只工具、只有名字说明与 schema 不带用法段;用法段在系统提示里', () => {
    const golden = (vendor: string) => JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `coding-tools.${vendor}.json`), 'utf8'))
    const openai = golden('openai') as { messages: { role: string; content: string }[]; tools: { type: string; function: Record<string, unknown> }[] }
    const anthropic = golden('anthropic') as { system: string; tools: Record<string, unknown>[] }
    expect(openai.tools.map((t) => Object.keys(t.function).sort())).toEqual(Array(3).fill(['description', 'name', 'parameters']))
    expect(openai.tools.map((t) => t.function.name)).toEqual(['bash', 'read', 'write'])
    expect(anthropic.tools.map((t) => Object.keys(t).sort())).toEqual(Array(3).fill(['description', 'input_schema', 'name']))
    expect(anthropic.tools.map((t) => t.name)).toEqual(['bash', 'read', 'write'])
    expect(openai.messages[0]).toMatchObject({ role: 'system' })
    for (const system of [openai.messages[0].content, anthropic.system]) {
      expect(system).toContain('<tool-usage>\n[bash]\n')
      expect(system.indexOf('<tool-usage>')).toBeLessThan(system.indexOf('<project-instructions>'))
    }
  })
})
