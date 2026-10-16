import type { PermissionDecision } from '@onething/contract/session-records'
import type { AskPolicy, ToolCallAfter, ToolCallBefore, ToolResultData, ToolSpec } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionRecorder } from '@onething/backend-next/permission'
import { TOUCHES_EVERYTHING, ToolArgsError, type Tool } from './toolkit-tool.js'

export const TOOL_RESULT_INLINE_LIMIT_BYTES = 32 * 1024

export interface ToolCallInput {
  readonly id: string
  readonly toolId: string
  readonly args: unknown
  readonly requestIndex: number
}

export interface ToolFootprint {
  readonly readOnly: boolean
  readonly touches: readonly string[]
}

export function footprintsConflict(a: ToolFootprint, b: ToolFootprint): boolean {
  if (a.readOnly && b.readOnly) return false
  if (a.touches.includes(TOUCHES_EVERYTHING) || b.touches.includes(TOUCHES_EVERYTHING)) return true
  return a.touches.some((key) => b.touches.includes(key))
}

export interface ToolRunContext {
  readonly sessionId: string
  readonly runId: string
  readonly workdir: string | null
  readonly askPolicy: AskPolicy
  readonly signal: AbortSignal
  readonly stageContext: StageContext
}

export interface ToolkitRecorder extends PermissionRecorder {
  toolCall(call: ToolCallInput): Promise<void>
  toolResult(callId: string, result: ToolResultData, ok: boolean, decision: PermissionDecision | null): Promise<void>
  toolOutput(callId: string, text: string): Promise<void>
}

export interface ToolRunOutcome {
  readonly result: ToolResultData
  readonly ok: boolean
  readonly decision: PermissionDecision | null
}

export interface ToolkitOptions {
  readonly coreTools: readonly Tool[]
  readonly stages: ExtensionHost
  readonly permissions: PermissionDesk
  readonly log: Logger
  readonly clock: Clock
}

export class Toolkit {
  private readonly tools = new Map<string, Tool>()

  constructor(private readonly options: ToolkitOptions) {
    for (const tool of options.coreTools) this.tools.set(tool.id, tool)
  }

  register(tool: Tool): () => void {
    if (this.tools.has(tool.id)) throw new Error(`工具 id 重复:${tool.id}`)
    this.tools.set(tool.id, tool)
    return () => { this.tools.delete(tool.id) }
  }

  surface(): readonly ToolSpec[] {
    return [...this.tools.values()].map((tool) => tool.spec())
  }

  footprint(toolId: string, args: unknown, workdir: string | null): ToolFootprint {
    const tool = this.tools.get(toolId)
    if (tool === undefined || workdir === null) return { readOnly: true, touches: [] }
    try {
      return { readOnly: !this.options.permissions.needsAsking(tool.effects), touches: tool.touches(tool.parse(args), workdir) }
    } catch {
      return { readOnly: true, touches: [] }
    }
  }

  async run(call: ToolCallInput, context: ToolRunContext, recorder: ToolkitRecorder): Promise<ToolRunOutcome> {
    const { stages, permissions } = this.options
    await recorder.toolCall(call)
    const before: ToolCallBefore = { runId: context.runId, id: call.id, toolId: call.toolId, args: call.args, veto: null }
    const reviewed = await stages.transform('toolCall.before', before, context.stageContext)
    if (reviewed.veto !== null) {
      return this.finish(recorder, call, { text: `工具调用被 ${reviewed.veto.by} 否决:${reviewed.veto.reason}` }, false, 'deny')
    }
    const tool = this.tools.get(call.toolId)
    if (!tool) return this.finish(recorder, call, { text: `没有这个工具:${call.toolId}` }, false, null)
    let args: unknown
    try {
      args = tool.parse(call.args)
    } catch (err) {
      return this.finish(recorder, call, { text: err instanceof ToolArgsError ? err.message : String(err) }, false, null)
    }
    if (context.workdir === null) return this.finish(recorder, call, { text: '这个会话没有工作目录,工具不能跑' }, false, null)
    const permission = await permissions.ask(
      { sessionId: context.sessionId, runId: context.runId, requestId: `perm-${call.id}`, toolCallId: call.id, title: `${tool.id} ${summarize(call.args)}`, effects: tool.effects },
      context.askPolicy,
      recorder,
    )
    if (permission.decision === 'deny') {
      return this.finish(recorder, call, { text: `用户没有放行(${permission.by})` }, false, 'deny')
    }
    let result: ToolResultData
    let ok = true
    try {
      result = await tool.run(args, { sessionId: context.sessionId, runId: context.runId, workdir: context.workdir, signal: context.signal, log: this.options.log.child(tool.id), clock: this.options.clock })
    } catch (err) {
      result = { text: `工具执行失败:${err instanceof Error ? err.message : String(err)}` }
      ok = false
    }
    const after: ToolCallAfter = { runId: context.runId, id: call.id, toolId: call.toolId, args: call.args, effects: tool.effects, decision: 'allow', result, ok }
    const final = await stages.transform('toolCall.after', after, context.stageContext)
    return this.finish(recorder, call, final.result, final.ok, 'allow')
  }

  private async finish(recorder: ToolkitRecorder, call: ToolCallInput, result: ToolResultData, ok: boolean, decision: PermissionDecision | null): Promise<ToolRunOutcome> {
    const capped = await this.cap(recorder, call.id, result)
    await recorder.toolResult(call.id, capped, ok, decision)
    return { result: capped, ok, decision }
  }

  private async cap(recorder: ToolkitRecorder, callId: string, result: ToolResultData): Promise<ToolResultData> {
    if (!('text' in result) || typeof result.text !== 'string') return result
    const bytes = Buffer.byteLength(result.text, 'utf8')
    if (bytes <= TOOL_RESULT_INLINE_LIMIT_BYTES) return result
    await recorder.toolOutput(callId, result.text)
    const head = Buffer.from(result.text, 'utf8').subarray(0, TOOL_RESULT_INLINE_LIMIT_BYTES).toString('utf8').replace(/\uFFFD+$/, '')
    return { text: `${head}\n[输出共 ${bytes} 字节,这里只有前 ${TOOL_RESULT_INLINE_LIMIT_BYTES} 字节;完整输出在对话进行中可查:session toolOutput callId=${callId}]`, fullBytes: bytes }
  }
}

function summarize(args: unknown): string {
  const text = JSON.stringify(args)
  return text.length > 80 ? `${text.slice(0, 77)}…` : text
}
