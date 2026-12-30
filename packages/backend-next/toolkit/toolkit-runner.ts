import type { ToolCatalogItem } from '@onething/contract/session'
import type { PermissionDecision, SessionOrigin, ToolMedia } from '@onething/contract/session-records'
import { appendable, type AskPolicy, type ToolCallAfter, type ToolCallBefore, type ToolResultData, type ToolSpec } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { HandleAccess } from '@onething/backend-next/handle'
import type { ExtensionHost, ExtensionTexts, StageContext, TextValues } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionRecorder, PermissionTable } from '@onething/backend-next/permission'
import type { SignalBus } from '@onething/backend-next/signal'
import { CALLS_PER_SESSION_LIMIT, CALL_HANDLE_KIND, callRef, type DetachedCalls } from '@onething/backend-next/process'
import { inlineText, type Ref } from '@onething/contract/shapes'
import { CallLife } from './toolkit-call-life.js'
import type { ShellCommands } from './toolkit-shell-commands.js'
import { runInToolCall } from './toolkit-call-scope.js'
import { clipToFile } from './toolkit-clip.js'
import { deliverableFile } from './toolkit-deliver.js'
import { OUTPUT_HANDLE_KIND, type ToolOutputs } from './toolkit-outputs.js'
import { ToolDeniedError, ToolGate, ToolRefusedError } from './toolkit-gate.js'
import { planExecution } from './toolkit-schedule.js'
import { resolveSelection, type ToolSelection, type ToolSet } from './toolkit-set.js'
import { ToolArgsError, type Tool, type ToolContext } from './toolkit-tool.js'
import type { ToolTouches } from './toolkit-touches.js'
import type { ShellPlace } from './tools/toolkit-tool-bash-terminal.js'
import { toolResultText, toolSpec, toolWords } from './toolkit-tool-words.js'

export const TOOLKIT_RUNNER_TEXT_FILE = 'toolkit/toolkit-runner.md'

export interface ToolCallInput {
  readonly id: string
  readonly toolId: string
  readonly args: unknown
  readonly requestIndex: number
}

export interface ToolRunContext {
  readonly sessionId: string
  readonly spaceId: string
  readonly runId: string
  readonly branchId: string
  readonly origin: SessionOrigin
  readonly detachable: boolean
  readonly workdir: string | null
  readonly fileWrites: boolean
  readonly fileReads: boolean
  readonly tools: readonly string[]
  readonly askPolicy: AskPolicy
  readonly signal: AbortSignal
  readonly stageContext: StageContext
  yolo(): boolean
  keepBlob(bytes: Uint8Array, mime: string): Promise<Ref>
  exit(ok: boolean, summary: string): Promise<void>
  readonly handles: HandleAccess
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

interface RegisteredTool {
  readonly tool: Tool
  readonly origin: string
  readonly texts: ExtensionTexts | null
}

interface PreparedCall {
  readonly call: ToolCallInput
  readonly tool: Tool
  readonly texts: ExtensionTexts | null
  readonly args: unknown
  readonly touches: ToolTouches
}

interface RanTool {
  readonly result: ToolResultData
  readonly ok: boolean
  readonly decision: PermissionDecision | null
}

export interface ToolkitOptions {
  readonly coreTools: readonly Tool[]
  readonly threadTools: readonly Tool[]
  readonly texts: ExtensionTexts
  readonly stages: ExtensionHost
  readonly permissions: PermissionDesk
  readonly log: Logger
  readonly clock: Clock
  readonly signals: SignalBus
  readonly outputs: ToolOutputs
  readonly processGroups: ShellPlace['processGroups']
  readonly commands: ShellCommands
  readonly calls: DetachedCalls
}

export class Toolkit {
  private readonly tools = new Map<string, RegisteredTool>()
  private readonly sets = new Map<string, { readonly set: ToolSet; readonly origin: string }>()
  private readonly pickOnly: ReadonlySet<string>

  constructor(private readonly options: ToolkitOptions) {
    for (const tool of options.coreTools) this.register(tool, 'core', options.texts)
    this.registerSet({ id: 'local', members: options.coreTools.map((tool) => tool.id) }, 'core')
    for (const tool of options.threadTools) this.register(tool, 'core', options.texts)
    this.pickOnly = new Set(options.threadTools.map((tool) => tool.id))
  }

  register(tool: Tool, origin: string, texts: ExtensionTexts | null): () => void {
    if (this.tools.has(tool.id)) throw new Error(`工具 id 重复:${tool.id}`)
    if (this.sets.has(tool.id)) throw new Error(`工具 id 与已登记的工具集合重名:${tool.id}(工具与集合共用一个名字空间)`)
    this.tools.set(tool.id, { tool, origin, texts })
    return () => { if (this.tools.get(tool.id)?.tool === tool) this.tools.delete(tool.id) }
  }

  registerSet(set: ToolSet, origin: string): () => void {
    if (this.sets.has(set.id)) throw new Error(`工具集合 id 重复:${set.id}`)
    if (this.tools.has(set.id)) throw new Error(`工具集合 id 与已登记的工具重名:${set.id}(工具与集合共用一个名字空间)`)
    const entry = { set, origin }
    this.sets.set(set.id, entry)
    return () => { if (this.sets.get(set.id) === entry) this.sets.delete(set.id) }
  }

  resolve(selection: readonly string[]): ToolSelection {
    return resolveSelection(selection, new Set(this.tools.keys()), new Map([...this.sets].map(([id, { set }]) => [id, set])))
  }

  defaultIds(): readonly string[] {
    return this.sorted().filter(({ tool }) => !this.pickOnly.has(tool.id)).map(({ tool }) => tool.id)
  }

  catalog(surface: readonly string[]): readonly ToolCatalogItem[] {
    const on = new Set(surface)
    return this.sorted().map(({ tool, origin, texts }) => ({ name: tool.id, description: toolWords(tool, texts).description, origin, onSurface: on.has(tool.id) }))
  }

  surface(ids?: readonly string[]): readonly ToolSpec[] {
    const wanted = ids === undefined ? null : new Set(ids)
    return this.sorted()
      .filter(({ tool }) => wanted === null || wanted.has(tool.id))
      .map(({ tool, origin, texts }) => ({ ...toolSpec(tool, texts), origin }))
  }

  usage(ids: readonly string[]): readonly { id: string; usage: string }[] {
    const wanted = new Set(ids)
    return this.sorted().flatMap(({ tool, texts }) => {
      const usage = wanted.has(tool.id) ? toolWords(tool, texts).usage : undefined
      return usage === undefined ? [] : [{ id: tool.id, usage }]
    })
  }

  private sorted(): RegisteredTool[] {
    return [...this.tools.values()].sort((a, b) => (a.tool.id < b.tool.id ? -1 : a.tool.id > b.tool.id ? 1 : 0))
  }

  async runBatch(calls: readonly ToolCallInput[], context: ToolRunContext, recorder: ToolkitRecorder): Promise<void> {
    const prepared = await this.prepare(calls, context, recorder)
    if (prepared.length === 0) return
    const table = await this.options.permissions.tableFor(context.workdir, [this.options.outputs.dirOf(context.sessionId)])
    const plan = planExecution(prepared.map((item) => item.touches))
    const finished: Promise<void>[] = []
    prepared.forEach((item, index) => {
      finished.push(Promise.all(plan[index].map((earlier) => finished[earlier])).then(() => this.execute(item, context, table, recorder)))
    })
    await Promise.all(finished)
  }

  private async prepare(calls: readonly ToolCallInput[], context: ToolRunContext, recorder: ToolkitRecorder): Promise<readonly PreparedCall[]> {
    const ready: PreparedCall[] = []
    for (const call of calls) {
      await recorder.toolCall(call)
      const registered = this.tools.get(call.toolId)
      if (registered === undefined) {
        await this.finish(context, recorder, call, { text: this.phrase('not-found', { tool: call.toolId }) }, false, null)
        continue
      }
      const { tool, texts } = registered
      if (!context.tools.includes(call.toolId)) {
        await this.finish(context, recorder, call, { text: this.phrase('not-on-surface', { tool: call.toolId }) }, false, null)
        continue
      }
      let args: unknown
      let touches: ToolTouches
      try {
        args = tool.parse(call.args)
        touches = await tool.touches(args, context)
      } catch (err) {
        await this.finish(context, recorder, call, { text: err instanceof ToolArgsError ? err.message : String(err) }, false, null)
        continue
      }
      ready.push({ call, tool, texts, args, touches })
    }
    const reviewed = await Promise.all(ready.map(async (item) => {
      const before: ToolCallBefore = { runId: context.runId, id: item.call.id, toolId: item.call.toolId, args: item.call.args, veto: null }
      const outcome = await this.options.stages.transform('toolCall.before', before, context.stageContext)
      if (outcome.veto === null) return item
      await this.finish(context, recorder, item.call, { text: this.phrase('vetoed', { by: outcome.veto.by, reason: outcome.veto.reason }) }, false, 'deny')
      return null
    }))
    return reviewed.filter((item): item is PreparedCall => item !== null)
  }

  private async execute(item: PreparedCall, context: ToolRunContext, table: PermissionTable, recorder: ToolkitRecorder): Promise<void> {
    const { call, tool, args } = item
    if (context.signal.aborted) {
      await this.finish(context, recorder, call, { text: this.phrase('aborted') }, false, null)
      return
    }
    if (context.detachable && this.options.calls.running(context.sessionId) >= CALLS_PER_SESSION_LIMIT) {
      await this.finish(context, recorder, call, { text: this.phrase('too-many-calls', { limit: CALLS_PER_SESSION_LIMIT }) }, false, null)
      return
    }
    const outputs = this.options.outputs.ofSession(context.sessionId)
    const life = new CallLife({
      clock: this.options.clock, signals: this.options.signals, sessionId: context.sessionId, runId: context.runId, callId: call.id,
      openLog: () => outputs.openLog(outputs.callLogFile(call.id)), runSignal: context.signal,
    })
    const gate = this.gateOf(item, context, table, recorder, life)
    const running = this.runTool(item, context, gate, life)
    const settled = context.detachable ? await life.within(running, tool.waitSeconds(args) * 1000) : { done: await running }
    if (settled === null) {
      await this.detach(item, context, recorder, life, running)
      return
    }
    life.settle()
    await life.output.discard().catch((err: unknown) => { this.options.log.warn('call output could not be discarded', { callId: call.id, err }) })
    const { ok, decision } = settled.done
    const result = withAttached(settled.done.result, life.media)
    if (decision !== 'allow') {
      await this.finish(context, recorder, call, result, ok, decision)
      return
    }
    const after: ToolCallAfter = { runId: context.runId, id: call.id, toolId: call.toolId, args: call.args, effects: gate.passed(), decision, result, ok, notes: appendable() }
    const final = await this.options.stages.transform('toolCall.after', after, context.stageContext)
    await this.finish(context, recorder, call, withNotes(final.result, final.notes), final.ok, decision)
  }

  private async runTool(item: PreparedCall, context: ToolRunContext, gate: ToolGate, life: CallLife): Promise<RanTool> {
    try {
      const result = await runInToolCall({ sessionId: context.sessionId, spaceId: context.spaceId, runId: context.runId, origin: context.origin }, () => item.tool.run(item.args, this.toolContext(item, context, gate, life)))
      return { result, ok: true, decision: 'allow' }
    } catch (err) {
      if (err instanceof ToolRefusedError) return { result: { text: err.message }, ok: false, decision: null }
      if (err instanceof ToolDeniedError) return { result: { text: err.by === 'aborted' ? this.phrase('aborted') : this.phrase('denied', { by: err.by }) }, ok: false, decision: 'deny' }
      return { result: { text: this.phrase('failed', { error: err instanceof Error ? err.message : String(err) }) }, ok: false, decision: 'allow' }
    }
  }

  private async detach(item: PreparedCall, context: ToolRunContext, recorder: ToolkitRecorder, life: CallLife, running: Promise<RanTool>): Promise<void> {
    const { call, tool, args } = item
    life.detach()
    const output = life.queued ? '' : await life.output.tail().catch(() => '')
    const file = life.output.file()
    const label = tool.callLabel(args, call.args)
    const name = await context.handles.open((number) => ({ source: { kind: CALL_HANDLE_KIND, ref: callRef(context.sessionId, number) }, label, file }))
    const ending = running.then(async ({ result, ok }) => {
      await life.output.end(resultText(result)).catch((err: unknown) => { this.options.log.warn('detached call output could not be finished', { callId: call.id, err }) })
      return { ok, ...tool.ending(result, ok) }
    })
    const entry = this.options.calls.add({
      sessionId: context.sessionId, number: name, label, toolId: tool.id, branchId: context.branchId, outputFile: file,
      startedAt: life.startedAt, queued: life.queued, ending, stop: () => { life.stop() }, remove: () => life.output.remove(),
    })
    life.whenStarted(entry.started)
    const seconds = Math.round((this.options.clock.now() - life.startedAt) / 1000)
    const key = life.queued ? 'detached-queued' : output === '' ? 'detached-silent' : 'detached'
    await this.finish(context, recorder, call, { text: this.phrase(key, { seconds, name, output }) }, true, 'allow')
  }

  private gateOf(item: PreparedCall, context: ToolRunContext, table: PermissionTable, recorder: ToolkitRecorder, life: CallLife): ToolGate {
    const { sessionId, runId, workdir, fileWrites, fileReads, askPolicy } = context
    const { permissions: desk, processGroups, clock, log, commands } = this.options
    const gate: ToolGate = new ToolGate({
      sessionId, runId, callId: item.call.id, toolId: item.tool.id, touches: item.touches, workdir, fileWrites, fileReads, askPolicy, table, desk, recorder, life, processGroups, clock, log,
      yolo: () => context.yolo(),
      commands: { names: () => commands.names(), lend: () => commands.lend(this.toolContext(item, context, gate, life)) },
    })
    return gate
  }

  private toolContext(item: PreparedCall, context: ToolRunContext, gate: ToolGate, life: CallLife): ToolContext {
    const { call, tool, texts } = item
    return {
      sessionId: context.sessionId, spaceId: context.spaceId, runId: context.runId, callId: call.id, origin: context.origin, workdir: context.workdir, sys: gate,
      outputs: this.options.outputs.ofSession(context.sessionId), handles: context.handles, signal: life.signal,
      log: this.options.log.child(tool.id), clock: this.options.clock,
      output: (text) => { life.output.write(text) },
      markQueued: () => { life.markQueued() },
      markStarted: () => { life.markStarted() },
      stopCall: async (number) => {
        const stopped = await this.options.calls.stop(context.sessionId, number)
        return stopped === null ? 'missing' : stopped.stopped ? 'stopped' : 'ended'
      },
      clip: async (text) => (await this.clip(context, call, text)).text,
      text: (key, values) => toolResultText(tool, texts, key, values),
      fileOf: async (requested) => deliverableFile((await gate.open(requested, 'read')).realPath, requested),
      keepMedia: (bytes, mime) => context.keepBlob(bytes, mime),
      attachMedia: (media) => { life.media.push(media) },
      exit: (ok, summary) => context.exit(ok, summary),
    }
  }

  private async finish(context: ToolRunContext, recorder: ToolkitRecorder, call: ToolCallInput, result: ToolResultData, ok: boolean, decision: PermissionDecision | null): Promise<ToolRunOutcome> {
    const capped = 'text' in result && typeof result.text === 'string' ? { ...result, ...(await this.clip(context, call, result.text)) } : result
    await recorder.toolResult(call.id, capped, ok, decision)
    return { result: capped, ok, decision }
  }

  private clip(context: ToolRunContext, call: ToolCallInput, text: string): Promise<{ readonly text: string; readonly fullBytes?: number }> {
    const { sessionId } = context
    return clipToFile(text, {
      save: () => this.options.outputs.save(sessionId, call.id, text),
      open: (file) => context.handles.open(() => ({ source: { kind: OUTPUT_HANDLE_KIND, ref: file }, label: this.phrase('output-label', { tool: call.toolId }), file })),
      phrase: (key, values) => this.phrase(key, values),
      log: this.options.log.child(call.id),
    })
  }

  private phrase(key: string, values?: TextValues): string {
    return this.options.texts.section(TOOLKIT_RUNNER_TEXT_FILE, key, values)
  }
}

function withAttached(result: ToolResultData, media: readonly ToolMedia[]): ToolResultData {
  if (media.length === 0 || !('text' in result)) return result
  return { ...result, media: [...(result.media ?? []), ...media] }
}

function withNotes(result: ToolResultData, notes: readonly string[]): ToolResultData {
  if (notes.length === 0 || !('text' in result) || typeof result.text !== 'string') return result
  return { ...result, text: [result.text, ...notes].join('\n\n') }
}

function resultText(result: ToolResultData): string {
  return 'text' in result ? inlineText(result.text) ?? '' : ''
}
