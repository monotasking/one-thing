import type { PermissionDecision } from '@onething/contract/session-records'
import type { AskPolicy, ToolCallAfter, ToolCallBefore, ToolResultData, ToolSpec } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionRecorder } from '@onething/backend-next/permission'
import { ToolArgsError, type Tool } from './toolkit-tool.js'

export interface ToolCallInput {
  readonly id: string
  readonly toolId: string
  readonly args: unknown
  readonly requestIndex: number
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

  readOnly(toolId: string): boolean {
    const tool = this.tools.get(toolId)
    return tool !== undefined && !this.options.permissions.needsAsking(tool.effects)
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
    await recorder.toolResult(call.id, result, ok, decision)
    return { result, ok, decision }
  }
}

function summarize(args: unknown): string {
  const text = JSON.stringify(args)
  return text.length > 80 ? `${text.slice(0, 77)}…` : text
}
