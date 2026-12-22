import type { ToolCatalogItem } from '@onething/contract/session'
import type { PermissionDecision, SessionOrigin } from '@onething/contract/session-records'
import type { AskPolicy, ToolCallAfter, ToolCallBefore, ToolResultData, ToolSpec } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { HandleAccess } from '@onething/backend-next/handle'
import type { ExtensionHost, ExtensionTexts, StageContext, TextValues } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionRecorder, PermissionTable } from '@onething/backend-next/permission'
import type { SignalBus } from '@onething/backend-next/signal'
import { CALLS_PER_SESSION_LIMIT, CALL_HANDLE_KIND, callRef, type DetachedCalls } from '@onething/backend-next/process'
import { inlineText } from '@onething/contract/shapes'
import { CallLife } from './toolkit-call-life.js'
import { runInToolCall } from './toolkit-call-scope.js'
import { TOOL_RESULT_INLINE_LIMIT_BYTES, headAndTail } from './toolkit-clip.js'
import { deliverableFile } from './toolkit-deliver.js'
import { OUTPUT_HANDLE_KIND, type ToolOutputs } from './toolkit-outputs.js'
import { planExecution, type ToolFootprint } from './toolkit-schedule.js'
import { resolveSelection, type ToolSelection, type ToolSet } from './toolkit-set.js'
import { ToolArgsError, type AlwaysOption, type TableQuestion, type Tool, type ToolContext } from './toolkit-tool.js'
import { toolResultText, toolSpec, toolWords } from './toolkit-tool-words.js'
import { LoadTool } from './tools/toolkit-tool-load.js'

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
  readonly tools: readonly string[]
  readonly askPolicy: AskPolicy
  readonly signal: AbortSignal
  readonly stageContext: StageContext
  yolo(): boolean
  loadTools(names: readonly string[]): Promise<void>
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
  readonly footprint: ToolFootprint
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
  readonly processGroups: ToolContext['processGroups']
  readonly calls: DetachedCalls
}

export class Toolkit {
  private readonly tools = new Map<string, RegisteredTool>()
  private readonly sets = new Map<string, { readonly set: ToolSet; readonly origin: string }>()
  private readonly loader: LoadTool
  private readonly pickOnly: ReadonlySet<string>

  constructor(private readonly options: ToolkitOptions) {
    for (const tool of options.coreTools) this.register(tool, 'core', options.texts)
    this.registerSet({ id: 'local', members: options.coreTools.map((tool) => tool.id) }, 'core')
    for (const tool of options.threadTools) this.register(tool, 'core', options.texts)
    this.pickOnly = new Set(options.threadTools.map((tool) => tool.id))
    this.loader = new LoadTool(this)
    this.register(this.loader, 'core', options.texts)
  }

  register(tool: Tool, origin: string, texts: ExtensionTexts | null): () => void {
    if (this.tools.has(tool.id)) throw new Error(`工具 id 重复:${tool.id}`)
    if (this.sets.has(tool.id)) throw new Error(`工具 id 与已登记的工具集合重名:${tool.id}(工具与集合共用一个名字空间)`)
    if (tool.tier === 'on-demand' && toolWords(tool, texts).usage !== undefined) throw new Error(`按需工具不许带用法段:${tool.id}(tier: on-demand 的工具用法写进 description;用法段进系统提示,加载一次就变一次)`)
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

  residentIds(): readonly string[] {
    return this.sorted().filter(({ tool }) => tool.tier === 'resident' && !this.pickOnly.has(tool.id)).map(({ tool }) => tool.id)
  }

  tierOf(name: string): Tool['tier'] | null {
    const tool = this.tools.get(name)?.tool
    if (tool !== undefined) return tool.tier
    if (!this.sets.has(name)) return null
    return this.onDemandOnly(this.resolve([name]).tools).length > 0 ? 'on-demand' : 'resident'
  }

  withLoaded(picked: readonly string[], loaded: readonly string[]): ToolSelection {
    const resolved = this.resolve(loaded)
    const loading = picked.includes(this.loader.id) && this.anyOnDemand()
    const tools = loading ? [...picked, ...this.onDemandOnly(resolved.tools)] : picked.filter((id) => id !== this.loader.id)
    return { tools: [...new Set(tools)].sort(), unknown: resolved.unknown }
  }

  private anyOnDemand(): boolean {
    return [...this.tools.values()].some(({ tool }) => tool.tier === 'on-demand')
  }

  private onDemandOnly(ids: readonly string[]): readonly string[] {
    return ids.filter((id) => this.tools.get(id)?.tool.tier === 'on-demand')
  }

  catalog(surface: readonly string[], loaded: readonly string[]): { loadable: boolean; items: readonly ToolCatalogItem[] } {
    const on = new Set(surface)
    const named = new Set(loaded)
    const loadedIds = new Set(this.resolve(loaded).tools)
    const item = (name: string, kind: ToolCatalogItem['kind'], description: string, origin: string, members: readonly string[]): ToolCatalogItem => {
      const ids = kind === 'set' ? members : [name]
      const onDemand = this.onDemandOnly(ids)
      return {
        name, kind, tier: onDemand.length > 0 ? 'on-demand' : 'resident', description, origin, members: [...members],
        onSurface: ids.length > 0 && ids.every((id) => on.has(id)), loaded: named.has(name) || (onDemand.length > 0 && onDemand.every((id) => loadedIds.has(id))),
      }
    }
    const tools = this.sorted().map(({ tool, origin, texts }) => item(tool.id, 'tool', toolWords(tool, texts).description, origin, []))
    const sets = [...this.sets.values()].map(({ set, origin }) => item(set.id, 'set', '', origin, this.resolve([set.id]).tools)).filter((entry) => entry.tier === 'on-demand')
    return { loadable: on.has(this.loader.id), items: [...tools, ...sets].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) }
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
    const plan = planExecution(prepared.map((item) => item.footprint))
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
      const refusal = tool.refusal(context.workdir)
      if (refusal !== null) {
        await this.finish(context, recorder, call, { text: refusal }, false, null)
        continue
      }
      let args: unknown
      let touches: readonly string[]
      try {
        args = tool.parse(call.args)
        touches = await tool.touches(args, context)
      } catch (err) {
        await this.finish(context, recorder, call, { text: err instanceof ToolArgsError ? err.message : String(err) }, false, null)
        continue
      }
      const refused = tool.refuseArgs(args, context)
      if (refused !== null) {
        await this.finish(context, recorder, call, { text: refused }, false, null)
        continue
      }
      ready.push({ call, tool, texts, args, footprint: { readOnly: this.options.permissions.isReadOnly(tool.effects), touches } })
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
    const question = await this.question(item, context, table)
    const always = await this.alwaysOption(item, question)
    const permission = await this.options.permissions.decide(
      { sessionId: context.sessionId, runId: context.runId, requestId: `perm-${context.runId}-${call.id}`, toolCallId: call.id, title: tool.askTitle(args, call.args), effects: tool.effects, alwaysLabel: always?.label ?? null },
      { insideTable: await this.insideTable(item, question), yolo: context.yolo() },
      context.askPolicy,
      recorder,
      context.signal,
    )
    if (permission.by === 'aborted') {
      await this.finish(context, recorder, call, { text: this.phrase('aborted') }, false, 'deny')
      return
    }
    if (permission.decision === 'deny') {
      await this.finish(context, recorder, call, { text: this.phrase('denied', { by: permission.by }) }, false, 'deny')
      return
    }
    if (permission.always === true && always !== null) await this.remember(item, always)
    if (context.detachable && this.options.calls.running(context.sessionId) >= CALLS_PER_SESSION_LIMIT) {
      await this.finish(context, recorder, call, { text: this.phrase('too-many-calls', { limit: CALLS_PER_SESSION_LIMIT }) }, false, 'allow')
      return
    }
    const outputs = this.options.outputs.ofSession(context.sessionId)
    const life = new CallLife({
      clock: this.options.clock, signals: this.options.signals, sessionId: context.sessionId, runId: context.runId, callId: call.id,
      openLog: () => outputs.openLog(outputs.callLogFile(call.id)), runSignal: context.signal,
    })
    const running = this.runTool(item, context, recorder, life)
    const settled = context.detachable ? await life.within(running, tool.waitSeconds(args) * 1000) : { done: await running }
    if (settled === null) {
      await this.detach(item, context, recorder, life, running)
      return
    }
    life.settle()
    await life.output.discard().catch((err: unknown) => { this.options.log.warn('call output could not be discarded', { callId: call.id, err }) })
    const { result, ok } = settled.done
    const after: ToolCallAfter = { runId: context.runId, id: call.id, toolId: call.toolId, args: call.args, effects: tool.effects, decision: 'allow', result, ok }
    const final = await this.options.stages.transform('toolCall.after', after, context.stageContext)
    await this.finish(context, recorder, call, final.result, final.ok, 'allow')
  }

  private async runTool(item: PreparedCall, context: ToolRunContext, recorder: ToolkitRecorder, life: CallLife): Promise<{ readonly result: ToolResultData; readonly ok: boolean }> {
    try {
      const result = await runInToolCall({ sessionId: context.sessionId, spaceId: context.spaceId, runId: context.runId, origin: context.origin }, () => item.tool.run(item.args, this.toolContext(item, context, recorder, life)))
      return { result, ok: true }
    } catch (err) {
      return { result: { text: this.phrase('failed', { error: err instanceof Error ? err.message : String(err) }) }, ok: false }
    }
  }

  private async detach(item: PreparedCall, context: ToolRunContext, recorder: ToolkitRecorder, life: CallLife, running: Promise<{ readonly result: ToolResultData; readonly ok: boolean }>): Promise<void> {
    const { call, tool, args } = item
    life.detach()
    const output = life.queued ? '' : await life.output.tail().catch(() => '')
    const file = life.output.file()
    const label = tool.askTitle(args, call.args)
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

  private async remember(item: PreparedCall, always: AlwaysOption): Promise<void> {
    try {
      await always.remember()
    } catch (err) {
      this.options.log.warn('tool could not remember the always answer, this call still runs', { toolId: item.tool.id, callId: item.call.id, err })
    }
  }

  private async question(item: PreparedCall, context: ToolRunContext, table: PermissionTable): Promise<TableQuestion> {
    const byEffects = !this.options.permissions.needsAsking(item.tool.effects)
    return { workdir: context.workdir, table, byEffects, commandRules: await this.options.permissions.commandRulesFor(context.workdir) }
  }

  private async insideTable(item: PreparedCall, question: TableQuestion): Promise<boolean> {
    try {
      return await item.tool.insideTable(item.args, question)
    } catch (err) {
      this.options.log.warn('tool could not tell whether the call is inside the permission table, asking', { toolId: item.tool.id, callId: item.call.id, err })
      return false
    }
  }

  private async alwaysOption(item: PreparedCall, question: TableQuestion): Promise<AlwaysOption | null> {
    try {
      return await item.tool.alwaysOption(item.args, question)
    } catch (err) {
      this.options.log.warn('tool could not offer an always option, the card has none', { toolId: item.tool.id, callId: item.call.id, err })
      return null
    }
  }

  private toolContext(item: PreparedCall, context: ToolRunContext, recorder: ToolkitRecorder, life: CallLife): ToolContext {
    const { call, tool, texts } = item
    let questions = 0
    return {
      sessionId: context.sessionId, spaceId: context.spaceId, runId: context.runId, callId: call.id, origin: context.origin, workdir: context.workdir, fileWrites: context.fileWrites,
      outputs: this.options.outputs.ofSession(context.sessionId), handles: context.handles, signal: life.signal,
      log: this.options.log.child(tool.id), clock: this.options.clock, processGroups: this.options.processGroups,
      output: (text) => { life.output.write(text) },
      markQueued: () => { life.markQueued() },
      markStarted: () => { life.markStarted() },
      stopCall: async (number) => {
        const stopped = await this.options.calls.stop(context.sessionId, number)
        return stopped === null ? 'missing' : stopped.stopped ? 'stopped' : 'ended'
      },
      clip: async (text) => (await this.clip(context, call, text)).text,
      text: (key, values) => toolResultText(tool, texts, key, values),
      loadTools: (names) => context.loadTools(names),
      fileOf: (requested) => deliverableFile(context, requested),
      exit: (ok, summary) => context.exit(ok, summary),
      askPermission: async (title, effects = tool.effects) => {
        if (life.detached) return 'deny'
        questions += 1
        const outcome = await this.options.permissions.decide(
          { sessionId: context.sessionId, runId: context.runId, requestId: `perm-${context.runId}-${call.id}-${questions}`, toolCallId: call.id, title, effects, alwaysLabel: null },
          { insideTable: !this.options.permissions.needsAsking(effects), yolo: context.yolo() },
          context.askPolicy,
          recorder,
          life.signal,
        )
        return outcome.decision
      },
    }
  }

  private async finish(context: ToolRunContext, recorder: ToolkitRecorder, call: ToolCallInput, result: ToolResultData, ok: boolean, decision: PermissionDecision | null): Promise<ToolRunOutcome> {
    const capped = 'text' in result && typeof result.text === 'string' ? { ...result, ...(await this.clip(context, call, result.text)) } : result
    await recorder.toolResult(call.id, capped, ok, decision)
    return { result: capped, ok, decision }
  }

  private async clip(context: ToolRunContext, call: ToolCallInput, text: string): Promise<{ readonly text: string; readonly fullBytes?: number }> {
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes <= TOOL_RESULT_INLINE_LIMIT_BYTES) return { text }
    const { sessionId } = context
    const file = await this.options.outputs.save(sessionId, call.id, text).catch((err: unknown) => {
      this.options.log.warn('full tool output could not be saved', { sessionId, callId: call.id, err })
      return null
    })
    const name = file === null ? null : await context.handles.open(() => ({ source: { kind: OUTPUT_HANDLE_KIND, ref: file }, label: this.phrase('output-label', { tool: call.toolId }), file })).catch((err: unknown) => {
      this.options.log.warn('full tool output got no handle', { sessionId, callId: call.id, err })
      return null
    })
    const omittedLine = (omitted: number): string => {
      if (file === null) return this.phrase('clipped-unsaved', { bytes: omitted })
      return name === null ? this.phrase('clipped-file', { bytes: omitted, path: file }) : this.phrase('clipped', { bytes: omitted, name, path: file })
    }
    return { text: headAndTail(text, omittedLine), fullBytes: bytes }
  }

  private phrase(key: string, values?: TextValues): string {
    return this.options.texts.section(TOOLKIT_RUNNER_TEXT_FILE, key, values)
  }
}

function resultText(result: ToolResultData): string {
  return 'text' in result ? inlineText(result.text) ?? '' : ''
}
