import type { CommandInput, CommandOutput } from '@onething/contract/contract-define'
import type { ModelEvent, ModelEventGiven, ModelRequestOnWire, OfferedProviderGiven, OfferedTool, UsableModelOnWire } from '@onething/contract/extension-models'
import type { ExtensionManifest, ExtensionStorageKind } from '@onething/contract/extension-manifest'
import type { CommandAnswerOnWire, CommandContextOnWire, CompletionOnWire, ProcessOutcomeOnWire, StageContextOnWire } from '@onething/contract/extension-protocol'
import type { ExtensionTexts } from '@onething/contract/extension-texts'
import type { FoldedMessage, FoldedSession } from '@onething/contract/session-fold'
import type { ExtRecord, SealedSessionRecord } from '@onething/contract/session-records'
import type { SessionCard, SessionContract, SessionStatus } from '@onething/contract/session'
import type { Inline } from '@onething/contract/shapes'
import type { AnswerOptions, AnswerStage, ModelChoice, ModelMessage, Patch, RegisterOptions, RequestParams, SessionTask, Stage, StageAnswer, StageData, TransformStage } from '@onething/contract/stages'

export interface ExtensionLog {
  debug(message: string, fields?: Record<string, unknown>): void
  info(message: string, fields?: Record<string, unknown>): void
  warn(message: string, fields?: Record<string, unknown>): void
  error(message: string, fields?: Record<string, unknown>): void
}

export interface StageContext extends StageContextOnWire {
  readonly signal: AbortSignal
}

export type Transform<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => Patch<S> | undefined | void | Promise<Patch<S> | undefined | void>
export type Observe<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => void | Promise<void>
export type Answer<S extends AnswerStage> = (data: Readonly<StageData[S]>, ctx: StageContext) => StageAnswer<S> | undefined | void | Promise<StageAnswer<S> | undefined | void>

export interface ExtensionStages {
  transform<S extends TransformStage>(stage: S, fn: Transform<S>): () => void
  transform<S extends TransformStage>(stage: S, options: RegisterOptions, fn: Transform<S>): () => void
  observe<S extends Stage>(stage: S, fn: Observe<S>): () => void
  observe<S extends Stage>(stage: S, options: RegisterOptions, fn: Observe<S>): () => void
  answer<S extends AnswerStage>(stage: S, fn: Answer<S>): () => void
  answer<S extends AnswerStage>(stage: S, options: AnswerOptions<S>, fn: Answer<S>): () => void
}

export interface CommandRequest {
  readonly name: string
  readonly args: readonly string[]
  readonly stdin: string
}

export interface CommandContext extends CommandContextOnWire {
  readonly signal: AbortSignal
  ask(question: { readonly kind: string; readonly title: string }): Promise<boolean>
}

export interface Command {
  readonly name: string
  run(request: CommandRequest, ctx: CommandContext): CommandAnswerOnWire | Promise<CommandAnswerOnWire>
}

export interface SessionRecordSeen {
  readonly sessionId: string
  readonly record: SealedSessionRecord
}

export interface ExtensionSessions {
  get(sessionId: string): Promise<FoldedSession>
  task(sessionId: string): Promise<SessionTask>
  status(sessionId: string): Promise<SessionStatus>
  children(sessionId: string): Promise<readonly SessionCard[]>
  list(filter?: { readonly spaceId?: string }): Promise<readonly SessionCard[]>
  invalidate(sessionId?: string): void
  spaceOf(sessionId: string): Promise<string>
  messagesOnBranch(sessionId: string, branchId?: string): Promise<readonly FoldedMessage[]>
  countTokens(sessionId: string, messages: readonly ModelMessage[], model?: ModelChoice): Promise<number>
  textOf(sessionId: string, content: Inline): Promise<string>
  create(input: CommandInput<SessionContract, 'create'>): Promise<{ readonly id: string }>
  send(sessionId: string, text: string, options?: { readonly clipAs?: string }): Promise<CommandOutput<SessionContract, 'send'> | { readonly messageId: string; readonly held: true }>
  rename(sessionId: string, title: string): Promise<void>
  stop(sessionId: string): Promise<boolean>
  notify(sessionId: string, notice: { readonly text: string; readonly attachments?: readonly { readonly path: string; readonly name?: string; readonly mime?: string }[] }): Promise<void>
  observe(listener: (seen: SessionRecordSeen) => void | Promise<void>): () => void
}

export interface CompletionInput {
  readonly sessionId?: string
  readonly spaceId?: string
  readonly providerId?: string
  readonly modelId?: string
  readonly system?: string
  readonly messages: readonly ModelMessage[]
  readonly purpose: string
  readonly params?: RequestParams
  readonly tools?: readonly OfferedTool[]
  readonly signal?: AbortSignal
}

export interface ExtensionModels {
  complete(input: CompletionInput): Promise<CompletionOnWire>
  stream(input: CompletionInput): AsyncIterable<ModelEvent>
  list(where?: { readonly sessionId?: string; readonly spaceId?: string }): Promise<readonly UsableModelOnWire[]>
}

export interface ModelRequest extends ModelRequestOnWire {
  readonly signal: AbortSignal
}

export interface ModelProvider extends OfferedProviderGiven {
  stream?(request: ModelRequest): AsyncIterable<ModelEventGiven>
}

export interface ExtensionStorage {
  ensureDir(kind: ExtensionStorageKind, name?: string): Promise<string>
  readJson<T>(kind: ExtensionStorageKind, name: string): Promise<T | null>
  writeJson(kind: ExtensionStorageKind, name: string, value: unknown): Promise<void>
  writeText(kind: ExtensionStorageKind, name: string, text: string): Promise<string>
  remove(kind: ExtensionStorageKind, name: string): Promise<void>
  list(kind: ExtensionStorageKind): Promise<readonly string[]>
}

export interface ExtensionSettings {
  get<T extends Record<string, unknown>>(): T
  patch(patch: Record<string, unknown>): Promise<void>
  onChange(listener: (value: Record<string, unknown>, keys: readonly string[]) => void): () => void
}

export interface ExtensionCalls {
  has(id: string): Promise<boolean>
  call<T>(id: string, method: string, input: Record<string, unknown>, options?: { readonly signal?: AbortSignal }): Promise<T>
}

export interface ExtensionApi {
  readonly id: string
  readonly log: ExtensionLog
  readonly stages: ExtensionStages
  readonly sessions: ExtensionSessions
  readonly models: ExtensionModels
  readonly providers: { register(provider: ModelProvider): () => void }
  readonly provider: { answer(stream: (request: ModelRequest) => AsyncIterable<ModelEventGiven>): () => void }
  readonly commands: { register(command: Command): () => void }
  readonly storage: ExtensionStorage
  readonly ledger: {
    read(sessionId: string, options?: { readonly after?: number }): Promise<readonly SealedSessionRecord[]>
    append(sessionId: string, record: ExtRecord): Promise<number>
  }
  readonly settings: ExtensionSettings
  readonly secrets: { get(name: string): Promise<string | null> }
  readonly texts: ExtensionTexts
  readonly process: { run(command: string, args: readonly string[], options?: { readonly cwd?: string; readonly env?: Readonly<Record<string, string>>; readonly timeoutMs?: number }): Promise<ProcessOutcomeOnWire> }
  readonly extensions: ExtensionCalls
  onDispose(dispose: () => void | Promise<void>): void
}

export interface ExtensionDefinition {
  readonly manifest: ExtensionManifest
  activate(api: ExtensionApi): void | Promise<void>
}

export interface ProtocolExtension extends ExtensionDefinition {
  readonly speaks: 'protocol'
}

export function defineExtension(definition: ExtensionDefinition): ProtocolExtension {
  return { ...definition, speaks: 'protocol' }
}
