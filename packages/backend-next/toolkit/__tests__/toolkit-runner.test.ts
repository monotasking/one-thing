import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import type { ToolResultData } from '@onething/contract/stages'
import { Toolkit, TOOL_RESULT_INLINE_LIMIT_BYTES, type ToolCallInput, type ToolkitRecorder, type ToolRunContext } from '../toolkit-runner.js'
import { Tool } from '../toolkit-tool.js'
import { CORE_TOOLS } from '../toolkit.js'

class CountingTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = []
  runs = 0
  constructor(readonly id: string) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> {
    this.runs += 1
    return Promise.resolve({ text: `${this.id} 跑了` })
  }
}

class DocumentedTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = []
  constructor(readonly id: string, readonly tier: 'resident' | 'on-demand', readonly usage: string | undefined) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: this.id }) }
}

class LoudTool extends Tool {
  readonly id = 'loud'
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = []
  constructor(private readonly bytes: number) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: 'x'.repeat(this.bytes) }) }
}

const toolkitOf = (tools: readonly Tool[]) => new Toolkit({
  coreTools: tools, deliverTools: [], stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions: new PermissionDesk({ clock: systemClock, log: noopLogger }), log: noopLogger, clock: systemClock, processGroups: { track: () => () => undefined },
})

const contextWith = (tools: readonly string[], workdir: string | null = '/workdir'): ToolRunContext => {
  const signal = new AbortController().signal
  return {
    sessionId: 's', runId: 'r', origin: { sessionId: 's', messageId: 'm' }, workdir, tools, askPolicy: { wait: 'forever', unanswered: 'reject' }, signal,
    stageContext: { sessionId: 's', runId: 'r', signal, log: noopLogger }, loadTools: () => Promise.resolve(), postFileNotice: () => Promise.reject(new Error('这里的工具不交文件')),
  }
}

const recording = () => {
  const results = new Map<string, { readonly text: string; readonly ok: boolean }>()
  const fullBytes = new Map<string, number | undefined>()
  const outputs = new Map<string, string>()
  const asked: string[] = []
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result, ok) => {
      results.set(callId, { text: 'text' in result ? String(result.text) : '', ok })
      fullBytes.set(callId, 'fullBytes' in result ? result.fullBytes : undefined)
      return Promise.resolve()
    },
    toolOutput: (callId, text) => {
      outputs.set(callId, text)
      return Promise.resolve()
    },
    asked: (request) => {
      asked.push(request.requestId)
      return Promise.resolve()
    },
    answered: () => Promise.resolve(),
  }
  return { recorder, results, fullBytes, outputs, asked }
}

const call = (id: string, toolId: string, args: unknown = {}): ToolCallInput => ({ id, toolId, args, requestIndex: 0 })

describe('Toolkit.runBatch 只跑本轮工具面上的工具', () => {
  it('登记了但不在本轮工具面上:记失败结果、写明不在工具面上、run 不被调用;同一批里面上的工具照常跑;没登记的照旧答没有这个工具', async () => {
    const read = new CountingTool('read')
    const bash = new CountingTool('bash')
    const { recorder, results } = recording()
    await toolkitOf([read, bash]).runBatch([call('c1', 'read'), call('c2', 'bash'), call('c3', 'ghost')], contextWith(['bash']), recorder)
    expect(results.get('c1')).toEqual({ text: '工具 read 不在本会话的工具面上', ok: false })
    expect(read.runs).toBe(0)
    expect(results.get('c2')).toEqual({ text: 'bash 跑了', ok: true })
    expect(bash.runs).toBe(1)
    expect(results.get('c3')).toEqual({ text: '没有这个工具:ghost', ok: false })
  })

  it('本轮工具面上有它:照常跑', async () => {
    const read = new CountingTool('read')
    const { recorder, results } = recording()
    await toolkitOf([read]).runBatch([call('c1', 'read')], contextWith(['read']), recorder)
    expect(results.get('c1')).toEqual({ text: 'read 跑了', ok: true })
    expect(read.runs).toBe(1)
  })
})

describe('Toolkit.runBatch 与工作目录', () => {
  it('会话没有工作目录:不需要工作目录的工具照常跑;read / write / bash 自己拒,答「这个会话没有工作目录,工具不能跑」、不问权限', async () => {
    const stub = new CountingTool('stub')
    const { recorder, results, asked } = recording()
    await toolkitOf([stub, ...CORE_TOOLS]).runBatch(
      [call('c1', 'stub'), call('c2', 'read', { path: 'a.txt' }), call('c3', 'write', { path: 'a.txt', content: 'x' }), call('c4', 'bash', { command: 'ls' })],
      contextWith(['bash', 'read', 'stub', 'write'], null), recorder,
    )
    expect(results.get('c1')).toEqual({ text: 'stub 跑了', ok: true })
    expect(stub.runs).toBe(1)
    for (const id of ['c2', 'c3', 'c4']) expect(results.get(id), id).toEqual({ text: '这个会话没有工作目录,工具不能跑', ok: false })
    expect(asked).toEqual([])
  })

  it('路径出界:那一条调用记失败「在工作目录之外」,同一批里别的调用照常跑,runBatch 不抛', async () => {
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-outside-'))
    try {
      const stub = new CountingTool('stub')
      const { recorder, results } = recording()
      await toolkitOf([stub, ...CORE_TOOLS]).runBatch([call('c1', 'read', { path: '../outside.txt' }), call('c2', 'stub')], contextWith(['read', 'stub'], workdir), recorder)
      expect(results.get('c1')).toEqual({ text: '工具 read 的参数不对:路径 ../outside.txt 在工作目录之外', ok: false })
      expect(results.get('c2')).toEqual({ text: 'stub 跑了', ok: true })
    } finally {
      await fs.rm(workdir, { recursive: true, force: true })
    }
  })
})

describe('送模型的那份结果封顶 32KB', () => {
  it('超过封顶:模型拿前 32KB 加一句能照做的话(重定向进文件再用 read 分页读),不提界面才用得上的 callId;fullBytes 记原大小,完整输出交给 recorder.toolOutput', async () => {
    const { recorder, results, fullBytes, outputs } = recording()
    await toolkitOf([new LoudTool(40_000)]).runBatch([call('c1', 'loud')], contextWith(['loud']), recorder)
    const sent = results.get('c1')!.text
    expect(sent.endsWith('\n[输出共 40000 字节,这里只有前 32KB;要全文把输出重定向进文件再用 read 分页读]')).toBe(true)
    expect(sent).not.toContain('callId')
    expect(sent.startsWith('x'.repeat(TOOL_RESULT_INLINE_LIMIT_BYTES))).toBe(true)
    expect(fullBytes.get('c1')).toBe(40_000)
    expect(outputs.get('c1')).toHaveLength(40_000)
  })

  it('不超过封顶:原样送出,不带 fullBytes,不进 toolOutput', async () => {
    const { recorder, results, fullBytes, outputs } = recording()
    await toolkitOf([new LoudTool(TOOL_RESULT_INLINE_LIMIT_BYTES)]).runBatch([call('c1', 'loud')], contextWith(['loud']), recorder)
    expect(results.get('c1')!.text).toHaveLength(TOOL_RESULT_INLINE_LIMIT_BYTES)
    expect(fullBytes.get('c1')).toBeUndefined()
    expect(outputs.has('c1')).toBe(false)
  })

  it('read 一页连行号与末尾一行都不超过封顶:400 行 × 80 字符的文件缺省读,末尾仍是续读那行、没被封顶截掉;按它给的 offset 能接着读完', async () => {
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-runner-'))
    try {
      const lines = Array.from({ length: 400 }, (_, i) => String(i + 1).padStart(80, '-'))
      await fs.writeFile(path.join(workdir, 'wide.txt'), lines.join('\n'))
      const { recorder, results, outputs } = recording()
      await toolkitOf(CORE_TOOLS).runBatch([call('c1', 'read', { path: 'wide.txt' })], contextWith(['read'], workdir), recorder)
      const first = results.get('c1')!.text
      expect(Buffer.byteLength(first, 'utf8')).toBeLessThanOrEqual(TOOL_RESULT_INLINE_LIMIT_BYTES)
      expect(first).not.toContain('输出共')
      expect(outputs.has('c1')).toBe(false)
      const footer = /\n\[第 1–(\d+) 行,后面还有;用 offset=(\d+) 继续\]$/.exec(first)
      expect(footer).not.toBeNull()
      const last = Number(footer![1])
      const next = Number(footer![2])
      expect(next).toBe(last + 1)
      expect(first.split('\n').at(-2)).toBe(`${last}\t${lines[last - 1]}`)
      await toolkitOf(CORE_TOOLS).runBatch([call('c2', 'read', { path: 'wide.txt', offset: next })], contextWith(['read'], workdir), recorder)
      const second = results.get('c2')!.text
      expect(second.startsWith(`${next}\t${lines[next - 1]}\n`)).toBe(true)
      expect(second.endsWith(`[第 ${next}–400 行,到文件末尾]`)).toBe(true)
    } finally {
      await fs.rm(workdir, { recursive: true, force: true })
    }
  })
})

describe('用法段的登记规矩', () => {
  it('按需工具带用法段:扩展登记与核心登记都当场拒,错误里写着工具 id;不带用法段的按需工具、带用法段的常驻工具照常登记;工具定义(surface)永远不带 usage,用法另走 usage(ids)', () => {
    const kit = toolkitOf([])
    expect(() => kit.register(new DocumentedTool('issues_list', 'on-demand', '先列再建'), 'ext:x')).toThrow(/按需工具不许带用法段:issues_list/)
    expect(kit.surface().map((spec) => spec.name)).toEqual(['tools_load'])
    expect(() => toolkitOf([new DocumentedTool('lazy', 'on-demand', '说明')])).toThrow(/按需工具不许带用法段:lazy/)
    kit.register(new DocumentedTool('plain', 'on-demand', undefined), 'ext:x')
    kit.register(new DocumentedTool('guide', 'resident', '先读再写'), 'ext:x')
    expect(kit.surface(['guide', 'plain'])).toEqual([
      { name: 'guide', description: '占位', inputSchema: { type: 'object' }, origin: 'ext:x' },
      { name: 'plain', description: '占位', inputSchema: { type: 'object' }, origin: 'ext:x' },
    ])
    expect(kit.usage(['plain', 'guide'])).toEqual([{ id: 'guide', usage: '先读再写' }])
    expect(kit.usage(['plain'])).toEqual([])
  })

  it('usage(ids) 只含面上带用法的工具、按 id 排序,不论登记顺序与 ids 的顺序', () => {
    const kit = toolkitOf(CORE_TOOLS)
    kit.register(new DocumentedTool('apply', 'resident', '先看 diff'), 'ext:x')
    expect(kit.usage(['write', 'bash', 'apply', 'ghost']).map((u) => u.id)).toEqual(['apply', 'bash', 'write'])
    expect(kit.usage(['read']).map((u) => u.id)).toEqual(['read'])
    expect(kit.usage([])).toEqual([])
  })

  it('三只核心工具都是常驻工具,各带一段不空的用法', () => {
    expect(CORE_TOOLS.map((tool) => [tool.id, tool.tier, (tool.usage ?? '').length > 0])).toEqual([['read', 'resident', true], ['write', 'resident', true], ['bash', 'resident', true]])
  })
})
