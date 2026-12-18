import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENCODE_FIXTURES, encodeRequest, ledgerNames } from '../../../../scripts/next-gate/view-goldens.js'

describe('编码金样(模型看到的消息列表 → 四种协议的请求体)', () => {
  for (const name of ledgerNames()) {
    it(`${name}:OpenAI Chat、Anthropic Messages、OpenAI Responses 与 Gemini 的请求体逐字等于金样`, async () => {
      const encoded = await encodeRequest(name)
      expect(encoded.openai).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.openai.json`), 'utf8')))
      expect(encoded.anthropic).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.anthropic.json`), 'utf8')))
      expect(encoded.responses).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.responses.json`), 'utf8')))
      expect(encoded.gemini).toEqual(JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `${name}.gemini.json`), 'utf8')))
    })
  }

  it('coding-tools:两家的 tools 字段是面上五只常驻工具、只有名字说明与 schema 不带用法段;用法段在系统提示里', () => {
    const golden = (vendor: string) => JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, `coding-tools.${vendor}.json`), 'utf8'))
    const openai = golden('openai') as { messages: { role: string; content: string }[]; tools: { type: string; function: Record<string, unknown> }[] }
    const anthropic = golden('anthropic') as { system: string; tools: Record<string, unknown>[] }
    expect(openai.tools.map((t) => Object.keys(t.function).sort())).toEqual(Array(5).fill(['description', 'name', 'parameters']))
    expect(openai.tools.map((t) => t.function.name)).toEqual(['bash', 'read', 'send_file', 'stop', 'write'])
    expect(anthropic.tools.map((t) => Object.keys(t).sort())).toEqual(Array(5).fill(['description', 'input_schema', 'name']))
    expect(anthropic.tools.map((t) => t.name)).toEqual(['bash', 'read', 'send_file', 'stop', 'write'])
    expect(openai.messages[0]).toMatchObject({ role: 'system' })
    for (const system of [openai.messages[0].content, anthropic.system]) {
      expect(system).toContain('<tool-usage>\n[bash]\n')
      expect(system.indexOf('<tool-usage>')).toBeLessThan(system.indexOf('<project-instructions>'))
    }
  })

  it('coding-tools:Responses 的 tools 字段是面上五只常驻工具,平铺 type / name / description / parameters / strict 五格且 strict 为 false;system 进 instructions,用法段在里面', () => {
    const golden = JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, 'coding-tools.responses.json'), 'utf8')) as { instructions: string; input: { role?: string }[]; tools: Record<string, unknown>[]; store: boolean; include: string[] }
    expect(golden.tools.map((t) => Object.keys(t).sort())).toEqual(Array(5).fill(['description', 'name', 'parameters', 'strict', 'type']))
    expect(golden.tools.map((t) => [t.type, t.name, t.strict])).toEqual([['function', 'bash', false], ['function', 'read', false], ['function', 'send_file', false], ['function', 'stop', false], ['function', 'write', false]])
    expect(golden.instructions).toContain('<tool-usage>\n[bash]\n')
    expect(golden.instructions.indexOf('<tool-usage>')).toBeLessThan(golden.instructions.indexOf('<project-instructions>'))
    expect(golden.input.some((item) => item.role === 'system')).toBe(false)
    expect(golden.store).toBe(false)
    expect(golden.include).toEqual(['reasoning.encrypted_content'])
  })

  it('attachments:Responses 里图片是 input_image 的 data URL 带 detail auto,文本附件段与用户的话都是 input_text,上下文更新是 developer 消息,助手的话是 output_text', () => {
    const golden = JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, 'attachments.responses.json'), 'utf8')) as { input: { type: string; role: string; content: Record<string, unknown>[] }[] }
    expect(golden.input.map((item) => [item.type, item.role])).toEqual([['message', 'developer'], ['message', 'user'], ['message', 'assistant']])
    const user = golden.input[1].content
    expect(user.map((block) => block.type)).toEqual(['input_image', 'input_text', 'input_text'])
    expect(user[0]).toMatchObject({ detail: 'auto', image_url: expect.stringMatching(/^data:image\/png;base64,/) })
    expect(String(user[1].text)).toMatch(/^<attachment name="notes.md" mime="text\/markdown">/)
    expect(golden.input[2].content).toEqual([{ type: 'output_text', text: '看到了两个附件:shot.png 和 notes.md。' }])
  })

  it('compact-branch-meta:Responses 的 input 从压缩摘要开始,摘要是一条用户 input_text', () => {
    const golden = JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, 'compact-branch-meta.responses.json'), 'utf8')) as { input: unknown[] }
    expect(golden.input).toEqual([{ type: 'message', role: 'user', content: [{ type: 'input_text', text: '前文摘要' }] }])
  })

  it('tool-and-permission:Responses 把一条助手消息拆成 function_call / function_call_output / message 三类项,call_id 对得上', () => {
    const golden = JSON.parse(readFileSync(path.join(ENCODE_FIXTURES, 'tool-and-permission.responses.json'), 'utf8')) as { input: Record<string, unknown>[] }
    expect(golden.input.slice(1)).toEqual([
      { type: 'function_call', call_id: 't1', name: 'read', arguments: '{"path":"a.ts"}' },
      { type: 'function_call_output', call_id: 't1', output: 'const a = 1' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'a 等于 1' }] },
    ])
  })
})
