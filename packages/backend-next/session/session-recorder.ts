import type { PermissionDecision, RunOutcome, SealedSessionRecord, SessionOrigin, SessionRecord, Usage } from '@onething/contract/session-records'
import type { RequestAfter, RequestBefore, Stage, TurnBlock } from '@onething/contract/stages'
import type { RequestBudget } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import type { PermissionAnswer, PermissionRequest } from '@onething/backend-next/permission'
import type { ModelStreamRecorder } from '@onething/backend-next/provider-call'
import type { ToolCallInput, ToolkitRecorder } from '@onething/backend-next/toolkit'
import { createHash } from 'node:crypto'
import type { SessionLedger } from './session-ledger.js'
import type { RunAbortedBy } from './session-run.js'

/**
 * 一轮 run 记账需要的那几格。`SessionRecorder` 写真实账本；一次性 run
 * （`session-oneshot`）用内存实现同一张表。`Run` / `ModelView` 只认这张接口。
 */
export interface RunRecorder {
  markRead(seq: number): void
  lastRead(): number | null
  append(record: SessionRecord, options?: { durable?: boolean }): Promise<number>
  runStart(data: { branchId: string; userMessageId: string; origin: SessionOrigin; providerId: string; modelId: string; environmentHash: string; environment: { turn: readonly TurnBlock[]; blocks: readonly TurnBlock[] } }): Promise<number>
  runRejected(by: `ext:${string}`, reason: string): Promise<number>
  runEnd(outcome: RunOutcome, extra?: { error?: { name: string; message: string }; by?: RunAbortedBy }): Promise<number>
  stageChanged(stage: Stage, by: string, fields: readonly string[]): void
  models(environmentHash: string): ModelStreamRecorder
  toolkit(): ToolkitRecorder
}

export class SessionRecorder implements RunRecorder {
  private readThrough: number | null = null

  constructor(private readonly ledger: SessionLedger, private readonly runId: string) {}

  markRead(seq: number): void {
    this.readThrough = seq
  }

  lastRead(): number | null {
    return this.readThrough
  }

  append(record: SessionRecord, options: { durable?: boolean } = {}): Promise<number> {
    return this.ledger.append(record, options)
  }

  runStart(data: { branchId: string; userMessageId: string; origin: SessionOrigin; providerId: string; modelId: string; environmentHash: string; environment: { turn: readonly TurnBlock[]; blocks: readonly TurnBlock[] } }): Promise<number> {
    return this.append({ type: 'run/start', data: { runId: this.runId, ...data } })
  }

  runRejected(by: `ext:${string}`, reason: string): Promise<number> {
    return this.append({ type: 'run/rejected', data: { runId: this.runId, by, reason } })
  }

  runEnd(outcome: RunOutcome, extra: { error?: { name: string; message: string }; by?: RunAbortedBy } = {}): Promise<number> {
    return this.append({ type: 'run/end', data: { runId: this.runId, outcome, ...extra } }, { durable: true })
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
      toolOutput: (callId: string, text: string) => this.ledger.saveScratch(callId, text),
      asked: async (request: PermissionRequest) => {
        await this.append({ type: 'permission/asked', data: { runId: this.runId, requestId: request.requestId, ...(request.toolCallId === null ? {} : { toolCallId: request.toolCallId }), title: request.title, effects: request.effects } })
      },
      answered: async (requestId: string, answer: PermissionAnswer) => {
        await this.append({ type: 'permission/answered', data: { requestId, decision: answer.decision, by: answer.by, ...(answer.always === true ? { always: true } : {}) } }, { durable: true })
      },
      waived: async (request: PermissionRequest) => {
        await this.append({ type: 'permission/waived', data: { runId: this.runId, requestId: request.requestId, ...(request.toolCallId === null ? {} : { toolCallId: request.toolCallId }), title: request.title, effects: request.effects, by: 'yolo' } })
      },
    }
  }

  async readAll(): Promise<SealedSessionRecord[]> {
    return this.ledger.read()
  }
}

export function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}
