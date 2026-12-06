import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ToolResultData } from '@onething/contract/stages'
import { loadTexts, nodeFileAccess, type ExtensionTexts, type TextValues } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { Tool } from '../toolkit-tool.js'
import { toolResultText, toolSpec, toolWords } from '../toolkit-tool-words.js'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-words-'))
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }) })

async function textsWith(files: Record<string, string>): Promise<ExtensionTexts> {
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, name), text)
  return loadTexts({ dir, names: Object.keys(files), files: { ...nodeFileAccess, watch: () => () => undefined }, log: noopLogger, onChanged: () => undefined })
}

class WordsTool extends Tool {
  readonly id = 'words_probe'
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'integer' } }, required: ['path'] }
  readonly effects: readonly string[] = []
  constructor(readonly textFile: string | null, readonly textValues: TextValues = {}, readonly description: string | null = null, readonly tier: 'resident' | 'on-demand' = 'resident') { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: '' }) }
}

const PROBE_MD = '# description\n读一个文件。\n\n# usage\n最多 {{limit}} 行。\n\n# param limit\n最多读几行,缺省 {{limit}}\n\n# result empty\n{{path}} 是空文件\n'

describe('工具的文字从 md 读', () => {
  it('description、usage 各是一节,param <名字> 并进 schema 那个参数(键序照旧,description 排在最后),{{值}} 用工具的 textValues 填', async () => {
    const texts = await textsWith({ 'probe.md': PROBE_MD })
    const tool = new WordsTool('probe.md', { limit: 400 })
    expect(toolSpec(tool, texts)).toEqual({
      name: 'words_probe',
      description: '读一个文件。',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'integer', description: '最多读几行,缺省 400' } }, required: ['path'] },
    })
    expect(JSON.stringify(toolSpec(tool, texts).inputSchema)).toBe('{"type":"object","properties":{"path":{"type":"string"},"limit":{"type":"integer","description":"最多读几行,缺省 400"}},"required":["path"]}')
    expect(toolWords(tool, texts).usage).toBe('最多 400 行。')
    expect(toolResultText(tool, texts, 'result empty', { path: 'a.txt' })).toBe('a.txt 是空文件')
  })

  it('没有 usage 那一节就没有用法段;没写 param 的参数 schema 原样;文字写在类里的工具照旧读类里的', async () => {
    const texts = await textsWith({ 'bare.md': '# description\n只有说明\n' })
    expect(toolWords(new WordsTool('bare.md'), texts)).toEqual({ description: '只有说明', usage: undefined, inputSchema: new WordsTool(null).inputSchema })
    expect(toolWords(new WordsTool(null, {}, '类里的说明'), null)).toEqual({ description: '类里的说明', usage: undefined, inputSchema: new WordsTool(null).inputSchema })
  })

  it('写错了都当场报错并写明工具与文件:类里与 md 两处都写、两处都没写、登记的人没给文字、认不出的节、参数不存在、参数在 schema 里已有说明、跑的时候读 result 以外的节', async () => {
    const texts = await textsWith({
      'probe.md': PROBE_MD,
      'stray.md': '# description\n说明\n\n# usgae\n拼错了\n',
      'ghost.md': '# description\n说明\n\n# param depth\n没有这个参数\n',
    })
    expect(() => toolWords(new WordsTool('probe.md', {}, '又写一遍'), texts)).toThrow('工具 words_probe 的文字在 probe.md,类里不许再写 description / usage')
    expect(() => toolWords(new WordsTool(null), texts)).toThrow('工具 words_probe 既没写 description,也没指 textFile')
    expect(() => toolWords(new WordsTool('probe.md'), null)).toThrow('工具 words_probe 的文字在 probe.md,登记它的人没给文字文件')
    expect(() => toolWords(new WordsTool('missing.md'), texts)).toThrow('清单的 texts 里没有 missing.md')
    expect(() => toolWords(new WordsTool('stray.md'), texts)).toThrow('工具文字文件 stray.md 里有认不出的节:「# usgae」')
    expect(() => toolWords(new WordsTool('ghost.md'), texts)).toThrow('工具文字文件 ghost.md 写了「# param depth」,工具 words_probe 的参数里没有 depth')
    expect(() => toolWords(new WordsTool('probe.md'), texts)).toThrow('probe.md 的「# usage」 里有 {{limit}},调用方没给这个值')
    const described = new (class extends WordsTool { override readonly inputSchema = { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'integer', description: '类里的' } }, required: ['path'] } })('probe.md', { limit: 1 })
    expect(() => toolWords(described, texts)).toThrow('工具 words_probe 的参数 limit 在 schema 里已有 description,又在 probe.md 里写了一遍')
    expect(() => toolResultText(new WordsTool('probe.md', { limit: 1 }), texts, 'usage')).toThrow('工具 words_probe 跑的时候只读「# result <名字>」那几节,不读「# usage」')
    expect(() => toolResultText(new WordsTool(null, {}, '说明'), null, 'result empty')).toThrow('工具 words_probe 没指 textFile,没有 result empty 这一节可读')
  })
})
