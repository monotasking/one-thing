import type { RunEnd, RunOutcome, SessionOrigin, Usage } from '@onething/contract/session-records'
import type { ModelMessage, RequestAttribution, TurnSetup, RequestParams, SessionEnvironment, Settle, Stage, ToolSpec } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionHost, ExtensionTexts, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk } from '@onething/backend-next/permission'
import type { ModelCalls, ModelStreamOutcome } from '@onething/backend-next/provider-call'
import type { ProviderToolCall } from '@onething/backend-next/provider'
import type { BlobStore } from '@onething/backend-next/storage'
import { outsideToolCall, type Toolkit } from '@onething/backend-next/toolkit'
import type { FoldedSession } from '@onething/contract/session-fold'
import { resolveIoOf } from './session-attachment-resolve.js'
import { attachmentInputsOf } from './session-attachments.js'
import type { ThinkingOf } from './session-environment.js'
import type { ExecutorRegistry } from './session-executors.js'
import { ModelView } from './session-model-view.js'
import type { NoticeBoard, NoticeTarget } from './session-notices.js'
import type { RunRecorder } from './session-recorder.js'

export type RunAbortedBy = NonNullable<RunEnd['data']['by']>

export interface RunHandle {
  readonly setup: TurnSetup
  readonly environment: SessionEnvironment
  readonly view: ModelView
  readonly models: { stream(input: { index: number; system: string; messages: readonly ModelMessage[]; tools: readonly ToolSpec[]; params?: RequestParams; attribution?: RequestAttribution }): Promise<ModelStreamOutcome> }
  readonly toolkit: { surface(): readonly ToolSpec[]; usage(): readonly { id: string; usage: string }[]; runBatch(calls: readonly ProviderToolCall[], requestIndex: number): Promise<void> }
  settle(): Promise<boolean>
  readonly signal: AbortSignal
  readonly log: Logger
}

export type ExecutorUse = 'view' | 'models.stream' | 'toolkit.run' | 'ask'

export interface RunExecutor {
  readonly id: string
  readonly uses: readonly ExecutorUse[]
  drive(handle: RunHandle): Promise<void>
}

export interface RunOptions {
  readonly setup: TurnSetup
  readonly environment: SessionEnvironment
  readonly recorder: RunRecorder
  readonly stages: ExtensionHost
  readonly texts: ExtensionTexts
  readonly models: ModelCalls
  readonly toolkit: Toolkit
  readonly permissions: PermissionDesk
  readonly executors: ExecutorRegistry
  readonly fold: () => FoldedSession
  readonly blobs: RunBlobReader
  readonly log: Logger
  readonly clock: Clock
  readonly origin: SessionOrigin
  readonly notices: NoticeBoard
  readonly fileNoticeTargets: readonly NoticeTarget[]
  readonly yolo: () => boolean
  readonly thinking: ThinkingOf
  readonly release: (end: () => Promise<void>, result: RunResult, read: RunRead) => Promise<boolean>
}

/** `Run` 对 blob 只读；一次性 run 用内存表实现它，不落盘。 */
export interface RunBlobReader {
  get(hash: string): Promise<Buffer>
}

export interface RunRead {
  readonly readThrough: number | null
  readonly mayContinue: boolean
}

export interface SetupTurnInput {
  readonly stages: ExtensionHost
  readonly base: TurnSetup
  readonly log: Logger
}

export interface TurnSetupResult {
  readonly setup: TurnSetup
  readonly changes: ReadonlyArray<{ readonly stage: Stage; readonly by: string; readonly fields: readonly string[] }>
}

export async function setupTurn(input: SetupTurnInput): Promise<TurnSetupResult> {
  const changes: Array<{ stage: Stage; by: string; fields: readonly string[] }> = []
  const setup = await input.stages.transform('turnSetup', input.base, {
    sessionId: input.base.sessionId, spaceId: input.base.environment.spaceId, runId: input.base.runId, signal: new AbortController().signal, log: input.log,
    recordStageChange: (change) => { changes.push(change) },
  })
  return { setup, changes }
}

export interface RunResult {
  readonly outcome: Settle['outcome']
  readonly usage: Usage
  readonly requests: number
}

export class Run {
  readonly id: string
  private readonly controller = new AbortController()
  private abortedBy: RunAbortedBy | null = null
  private usage: Usage = { inputTokens: 0, outputTokens: 0 }
  private requests = 0
  private settled: RunResult | null = null
  private readonly done: Promise<RunResult>
  private resolveDone!: (result: RunResult) => void

  constructor(private readonly options: RunOptions) {
    this.id = options.setup.runId
    this.done = new Promise((resolve) => { this.resolveDone = resolve })
  }

  start(): Promise<RunResult> {
    void outsideToolCall(() => this.execute())
    return this.done
  }

  finished(): Promise<RunResult> {
    return this.done
  }

  abort(by: RunAbortedBy): void {
    if (this.controller.signal.aborted) return
    this.abortedBy = by
    this.controller.abort()
  }

  private context(): StageContext {
    return {
      sessionId: this.options.setup.sessionId,
      spaceId: this.options.environment.spaceId,
      runId: this.id,
      signal: this.controller.signal,
      log: this.options.log,
      recordStageChange: (change) => this.options.recorder.stageChanged(change.stage, change.by, change.fields),
    }
  }

  private async execute(): Promise<void> {
    const { environment, executors } = this.options
    let outcome: RunOutcome = 'completed'
    let error: { name: string; message: string } | undefined
    try {
      const executor = executors.get(environment.executor)
      await executor.drive(this.handle())
      if (this.controller.signal.aborted) outcome = 'aborted'
    } catch (err) {
      outcome = this.controller.signal.aborted ? 'aborted' : 'failed'
      if (outcome === 'failed') error = err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) }
      this.options.log.warn('run failed', { runId: this.id, outcome, err })
    } finally {
      if (this.settled === null) await this.end(outcome, error, false)
      this.resolveDone(this.settled ?? { outcome, usage: this.usage, requests: this.requests })
    }
  }

  private async end(outcome: RunOutcome, error: { name: string; message: string } | undefined, mayContinue: boolean): Promise<boolean> {
    const { recorder, stages } = this.options
    const lastAssistant = this.options.fold().messages.find((m) => m.role === 'assistant' && m.id === this.id)
    const lastText = lastAssistant && lastAssistant.role === 'assistant' ? lastAssistant.parts.filter((p) => p.kind === 'text').map((p) => (p.kind === 'text' && typeof p.content === 'string' ? p.content : '')).join('') : null
    const settle: Settle = { runId: this.id, outcome, lastAssistantText: lastText, usage: this.usage, requests: this.requests }
    const result: RunResult = { outcome, usage: this.usage, requests: this.requests }
    let ended = true
    try {
      ended = await this.options.release(async () => {
        await recorder.runEnd(outcome, { ...(error ? { error } : {}), ...(this.abortedBy ? { by: this.abortedBy } : {}) })
        stages.observe('settle', settle, this.context())
      }, result, { readThrough: recorder.lastRead(), mayContinue })
    } finally {
      if (ended) this.settled = result
    }
    return ended
  }

  private handle(): RunHandle {
    const { setup, environment, recorder, stages, texts, models, toolkit, fold, blobs, log, origin, notices, fileNoticeTargets, yolo } = this.options
    const context = this.context()
    const providerId = setup.override.providerId ?? environment.providerId
    const modelId = setup.override.modelId ?? environment.modelId
    const thinking = providerId === environment.providerId && modelId === environment.modelId ? environment.thinking : this.options.thinking(environment.spaceId, providerId, modelId)
    const tools = (): readonly string[] => toolkit.withLoaded(environment.tools, fold().meta.loadedTools ?? []).tools
    const view = new ModelView({
      stages, recorder, fold, setup, environment, context,
      io: resolveIoOf(environment, blobs, attachmentInputsOf(models.info(environment.spaceId, providerId, modelId)), texts),
    })
    return {
      setup,
      environment,
      view,
      models: {
        stream: async (input) => {
          const outcome = await models.stream({
            runId: this.id, index: input.index, providerId, modelId, system: input.system, messages: input.messages, tools: input.tools,
            params: { ...(input.params ?? {}), ...(input.params?.thinking === undefined && thinking !== null ? { thinking } : {}) }, signal: this.controller.signal, ...(input.attribution === undefined ? {} : { attribution: input.attribution }),
          }, recorder.models(environment.inputsHash), context)
          this.requests += 1
          this.usage = addUsage(this.usage, outcome.usage)
          return outcome
        },
      },
      toolkit: {
        surface: () => toolkit.surface(tools()),
        usage: () => toolkit.usage(tools()),
        runBatch: (calls, requestIndex) => toolkit.runBatch(
          calls.map((call) => ({ id: call.id, toolId: call.name, args: call.args, requestIndex })),
          {
            sessionId: setup.sessionId, spaceId: environment.spaceId, runId: this.id, origin, workdir: environment.workdir, tools: tools(), askPolicy: setup.askPolicy, signal: this.controller.signal, stageContext: context, yolo,
            loadTools: async (names) => { await recorder.append({ type: 'tools/loaded', data: { names, by: 'model' } }) },
            postFileNotice: async (notice) => {
              for (const to of fileNoticeTargets) await notices.postNotice(to, { kind: 'file', from: { sessionId: setup.sessionId, runId: this.id, by: 'core' }, text: notice.text, attachments: notice.attachments })
            },
          },
          recorder.toolkit(),
        ),
      },
      settle: async () => this.settled !== null || this.end(this.controller.signal.aborted ? 'aborted' : 'completed', undefined, true),
      signal: this.controller.signal,
      log,
    }
  }
}

function addUsage(a: Usage, b: Usage): Usage {
  return { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens }
}
