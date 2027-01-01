/**
 * 一次性 run：跑一轮和会话一样的 loop，但不建会话、不落账本、不落 blob。
 *
 * 判词：深搜 / 摘要 / 翻译这类「问一次、拿一段文字」的扩展不需要一条会话记录。
 * 它们要的是**同一套 loop**（服务商、工具、权限、max steps、用量），不是一份
 * 用户能在列表里打开的历史。所以这里给 `Run` 换三样东西：
 *
 *   ① `RunRecorder` —— 内存记账，`foldAll` 照样折出一份 `FoldedSession`，模型历史、
 *      tool call / result、run/end 都与真会话说同一种话；
 *   ② `RunBlobs` —— 内存 blob 表；这次 run 的引用不写到磁盘；
 *   ③ 一个空的 `ExtensionHost` —— 只用于 `view` / `settle` 阶段。请求前后的
 *      `request.before` / `part.end` 仍走 `models` 自己的真 host，所以扩展对服务商
 *      请求的变换照旧生效；`settle` 不跑自动标题之类「属于一条真会话」的观察者。
 *
 * 会话本身仍是唯一的持久事实：需要历史、要能在列表里看见的东西，仍走
 * `api.sessions.create/send`。
 */
import { createHash, randomUUID } from 'node:crypto'
import { foldAll, type FoldedMessage, type FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type PermissionDecision, type RunOutcome, type SealedSessionRecord, type SessionOrigin, type SessionRecord, type Usage } from '@onething/contract/session-records'
import type { Ref } from '@onething/contract/shapes'
import { appendable, type ModelMessage, type RequestAfter, type RequestBefore, type SessionTask, type Stage, type SystemPromptMode, type ToolResultData, type TurnBlock } from '@onething/contract/stages'
import type { RequestBudget } from '@onething/contract/session-records'
import type { ModelStreamRecorder } from '@onething/backend-next/provider-call'
import type { ToolCallInput, ToolkitRecorder } from '@onething/backend-next/toolkit'
import type { PermissionAnswer, PermissionRequest } from '@onething/backend-next/permission'
import { ExtensionHost } from '@onething/backend-next/extension'
import type { OneShotInput, OneShotResult } from '@onething/backend-next/extension'
import type { ModelCalls } from '@onething/backend-next/provider-call'
import type { Toolkit } from '@onething/backend-next/toolkit'
import type { PermissionDesk } from '@onething/backend-next/permission'
import type { ExecutorRegistry } from './session-executors.js'
import type { SessionDeps } from './session-commands.js'
import { handleReserver, sessionHandles } from './session-handles.js'
import { Run, type RunAbortedBy, type RunResult } from './session-run.js'
import { hashText, type RunRecorder } from './session-recorder.js'

type OneShotDeps = Pick<SessionDeps, 'stages' | 'texts' | 'models' | 'toolkit' | 'outputs' | 'permissions' | 'executors' | 'defaults' | 'thinking' | 'log' | 'clock' | 'handleSources'>

/** 内存账本 + 内存 blob。只给一次 run 用，run 结束对象就丢。 */
export class OneShotRecorder implements RunRecorder {
  private readonly records: SealedSessionRecord[] = []
  private readonly blobs = new Map<string, Buffer>()
  private readThrough: number | null = null
  private seq = 0

  constructor(private readonly sessionId: string, private readonly runId: string, private readonly clock: { now(): number }) {}

  markRead(seq: number): void {
    this.readThrough = seq
  }

  lastRead(): number | null {
    return this.readThrough
  }

  append(record: SessionRecord, _options: { durable?: boolean } = {}): Promise<number> {
    this.seq += 1
    this.records.push({ ...record, seq: this.seq, time: this.clock.now() } as SealedSessionRecord)
    return Promise.resolve(this.seq)
  }

  runStart(data: { branchId: string; userMessageId: string; origin: SessionOrigin; providerId: string; modelId: string; environmentHash: string; environment: { blocks: readonly TurnBlock[] } }): Promise<number> {
    return this.append({ type: 'run/start', data: { runId: this.runId, ...data } })
  }

  runRejected(by: `ext:${string}`, reason: string): Promise<number> {
    return this.append({ type: 'run/rejected', data: { runId: this.runId, by, reason } })
  }

  runEnd(outcome: RunOutcome, extra: { error?: { name: string; message: string }; by?: RunAbortedBy } = {}): Promise<number> {
    return this.append({ type: 'run/end', data: { runId: this.runId, outcome, ...extra } })
  }

  stageChanged(stage: Stage, by: string, fields: readonly string[]): void {
    void this.append({ type: 'run/stage-changed', data: { runId: this.runId, stage, by: by.startsWith('ext:') ? (by as `ext:${string}`) : `ext:${by}`, fields } })
  }

  models(environmentHash: string): ModelStreamRecorder {
    return {
      recipe: async (request: RequestBefore, budget: RequestBudget) => {
        await this.append({ type: 'request/recipe', data: {
          runId: this.runId, requestIndex: request.index, providerId: request.providerId, modelId: request.modelId,
          systemHash: hashText(request.system),
          messages: request.messages.map((m, i) => ({ seq: i, contentHash: hashText(JSON.stringify(m.content)) })),
          environmentHash,
          budget,
          ...(this.readThrough === null ? {} : { readThrough: this.readThrough }),
        } })
      },
      partEnd: async (part) => {
        await this.append({ type: 'part/end', data: {
          runId: this.runId, requestIndex: part.requestIndex, partIndex: part.partIndex, kind: part.kind,
          content: part.content, annotations: part.annotations, startedAt: part.startedAt, endedAt: part.endedAt, ...(part.truncated ? { truncated: true as const } : {}),
        } })
      },
      toolRan: async (requestIndex, { name, args, result, ok, by }) => {
        const id = `ran-${randomUUID()}`
        await this.append({ type: 'toolCall/call', data: { runId: this.runId, requestIndex, id, toolId: name, args, ranBy: by } })
        await this.append({ type: 'toolCall/result', data: { runId: this.runId, id, result: { text: result }, ok } })
      },
      response: async (index: number, usage: Usage, finish: RequestAfter['finish']) => {
        await this.append({ type: 'request/response', data: { runId: this.runId, requestIndex: index, usage, finish } })
      },
      error: async (index, error) => {
        await this.append({ type: 'request/error', data: { runId: this.runId, requestIndex: index, error } })
      },
    }
  }

  toolkit(): ToolkitRecorder {
    return {
      toolCall: async (call: ToolCallInput) => {
        await this.append({ type: 'toolCall/call', data: { runId: this.runId, requestIndex: call.requestIndex, id: call.id, toolId: call.toolId, args: call.args } })
      },
      toolResult: async (callId: string, result: ToolResultData, ok: boolean, decision: PermissionDecision | null) => {
        await this.append({ type: 'toolCall/result', data: { runId: this.runId, id: callId, result, ok, ...(decision === null ? {} : { decision }) } })
      },
      asked: async (request: PermissionRequest) => {
        await this.append({ type: 'permission/asked', data: { runId: this.runId, requestId: request.requestId, ...(request.toolCallId === null ? {} : { toolCallId: request.toolCallId }), title: request.title, effects: request.effects } })
      },
      answered: async (requestId: string, answer: PermissionAnswer) => {
        await this.append({ type: 'permission/answered', data: { requestId, decision: answer.decision, by: answer.by, ...(answer.always === true ? { always: true } : {}) } })
      },
      waived: async (request: PermissionRequest) => {
        await this.append({ type: 'permission/waived', data: { runId: this.runId, requestId: request.requestId, ...(request.toolCallId === null ? {} : { toolCallId: request.toolCallId }), title: request.title, effects: request.effects, by: 'yolo' } })
      },
    }
  }

  fold(): FoldedSession {
    return foldAll(this.sessionId, this.records)
  }

  snapshot(): readonly SealedSessionRecord[] {
    return [...this.records]
  }

  keepBlob(bytes: Uint8Array, mime: string): Promise<Ref> {
    const hash = createHash('sha256').update(bytes).digest('hex')
    this.blobs.set(hash, Buffer.from(bytes))
    return Promise.resolve({ hash, bytes: bytes.length, mime })
  }

  readBlob(hash: string): Promise<Buffer> {
    const bytes = this.blobs.get(hash)
    return bytes === undefined ? Promise.reject(new Error(`一次性 run 没有这个 blob:${hash}`)) : Promise.resolve(bytes)
  }
}

/**
 * 跑一轮不带会话的 loop。失败（模型错 / 超步数）也把账折完再返回，
 * 调用方从 `outcome` 与 `text` 判结果，不靠异常。
 */
export async function runOneShot(deps: OneShotDeps, input: OneShotInput): Promise<OneShotResult> {
  const providerId = input.providerId || deps.defaults.providerId
  const modelId = input.modelId || deps.defaults.modelId
  if (!providerId || !modelId) throw new Error('一次性 run 没有可用的服务商 / 模型')

  const sessionId = `oneshot-${randomUUID()}`
  const runId = `run-${randomUUID()}`
  const messageId = `msg-${randomUUID()}`
  const origin: SessionOrigin = input.origin ?? { sessionId, messageId }
  const source = input.source ?? 'ext:oneshot'
  const recorder = new OneShotRecorder(sessionId, runId, deps.clock)

  const systemPrompt: SystemPromptMode = { mode: 'replace', text: input.system }
  const task: SessionTask = {
    identity: { id: sessionId, parentId: null, spaceId: input.spaceId, kind: 'chat', ordinal: null, channel: null },
    settings: {
      workdir: null, yolo: false, providerId, modelId, thinking: deps.thinking(input.spaceId, providerId, modelId),
      executor: 'local', systemPrompt, flags: {}, tools: input.tools, toolNames: input.tools, values: {},
    },
    open: { calls: [], names: [] },
    memory: { system: [], turn: [] },
    ext: {},
    inputsHash: hashText(`${input.system}\n${input.user}`),
  }

  await recorder.append({ type: 'message/user', data: { id: messageId, branchId: 'main', content: input.user, attachments: [], source, origin } })
  await recorder.runStart({
    branchId: 'main',
    userMessageId: messageId,
    origin,
    providerId,
    modelId,
    environmentHash: task.inputsHash,
    environment: { blocks: [] },
  })

  const setup = {
    runId,
    sessionId,
    branchId: 'main',
    userMessage: { id: messageId, content: input.user, source },
    task,
    isFirstInSession: true,
    override: { providerId, modelId },
    askPolicy: { wait: 0 as const, unanswered: 'reject' as const },
    reject: null,
    promptEphemeral: appendable<TurnBlock>(),
  }

  // 一次性 run 不跑「属于一条真会话」的 view / settle 观察者；
  // 服务商请求的 request.before / part.end 仍在 `models` 的真 host 上。
  const stages = new ExtensionHost({ clock: deps.clock, log: deps.log })
  const run = new Run({
    setup,
    task,
    recorder,
    stages,
    texts: deps.texts,
    models: deps.models,
    toolkit: deps.toolkit,
    permissions: deps.permissions,
    executors: deps.executors,
    fold: () => recorder.fold(),
    blobs: { get: (hash) => recorder.readBlob(hash), put: (bytes, mime) => recorder.keepBlob(bytes, mime) },
    log: deps.log,
    clock: deps.clock,
    origin,
    exit: () => Promise.reject(new Error('一次性对话不是线程,没有 exit')),
    handles: sessionHandles({
      fold: () => recorder.fold(), branchId: ROOT_BRANCH_ID, sources: deps.handleSources, reserve: handleReserver(() => recorder.fold()), append: async (record) => { await recorder.append(record) },
      identity: () => task.identity, runId, texts: deps.texts, keep: () => Promise.reject(new Error('一次性对话没有地方存交出去的东西')), postFiles: () => Promise.reject(new Error('一次性对话没有对话可放文件')),
    }),
    yolo: () => false,
    thinking: deps.thinking,
    release: async (end) => { await end(); return true },
  })

  const onAbort = (): void => run.abort('user')
  if (input.signal?.aborted) run.abort('user')
  else input.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const result: RunResult = await run.start()
    const fold = recorder.fold()
    const assistant = fold.messages.find((message) => message.role === 'assistant' && message.id === runId)
    const text = assistant?.role === 'assistant'
      ? assistant.parts.filter((part) => part.kind === 'text').map((part) => part.kind === 'text' && typeof part.content === 'string' ? part.content : '').join('')
      : ''
    const outcome: RunOutcome = result.outcome === 'rejected' ? 'failed' : result.outcome
    return { runId, outcome, text, messages: fold.messages, records: recorder.snapshot(), usage: result.usage, requests: result.requests }
  } finally {
    input.signal?.removeEventListener('abort', onAbort)
    await deps.outputs.removeUnrecordedSession(sessionId)
  }
}
