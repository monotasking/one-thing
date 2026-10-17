import { describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import type { ToolResultData } from '@onething/contract/stages'
import { Toolkit, type ToolCallInput, type ToolkitRecorder, type ToolRunContext } from '../toolkit-runner.js'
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

const toolkitOf = (tools: readonly Tool[]) => new Toolkit({
  coreTools: tools, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions: new PermissionDesk({ clock: systemClock, log: noopLogger }), log: noopLogger, clock: systemClock,
})

const contextWith = (tools: readonly string[]): ToolRunContext => {
  const signal = new AbortController().signal
  return {
    sessionId: 's', runId: 'r', workdir: '/workdir', tools, askPolicy: { wait: 'forever', unanswered: 'reject' }, signal,
    stageContext: { sessionId: 's', runId: 'r', signal, log: noopLogger },
  }
}

const recording = () => {
  const results = new Map<string, { readonly text: string; readonly ok: boolean }>()
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result, ok) => {
      results.set(callId, { text: 'text' in result ? String(result.text) : '', ok })
      return Promise.resolve()
    },
    toolOutput: () => Promise.resolve(),
    asked: () => Promise.resolve(),
    answered: () => Promise.resolve(),
  }
  return { recorder, results }
}

const call = (id: string, toolId: string): ToolCallInput => ({ id, toolId, args: {}, requestIndex: 0 })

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

describe('用法段的登记规矩', () => {
  it('按需工具带用法段:扩展登记与核心登记都当场拒,错误里写着工具 id;不带用法段的按需工具、带用法段的常驻工具照常登记;工具定义(surface)永远不带 usage,用法另走 usage(ids)', () => {
    const kit = toolkitOf([])
    expect(() => kit.register(new DocumentedTool('issues_list', 'on-demand', '先列再建'), 'ext:x')).toThrow(/按需工具不许带用法段:issues_list/)
    expect(kit.surface()).toEqual([])
    expect(() => toolkitOf([new DocumentedTool('lazy', 'on-demand', '说明')])).toThrow(/按需工具不许带用法段:lazy/)
    kit.register(new DocumentedTool('plain', 'on-demand', undefined), 'ext:x')
    kit.register(new DocumentedTool('guide', 'resident', '先读再写'), 'ext:x')
    expect(kit.surface()).toEqual([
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
