import { z } from 'zod'
import type { CommandInput, CommandOutput } from './contract-define.js'
import { modelEventSchema, offeredProviderSchema, providedProviderSchema, type ModelRequestOnWire, type OfferedTool, type UsableModelOnWire } from './extension-models.js'
import { EXTENSION_ID_PATTERN, extensionSecretSchema, type ExtensionManifest } from './extension-manifest.js'
import type { FoldedMessage, FoldedSession } from './session-fold.js'
import type { ExtRecord, NoticeAttachment, SealedSessionRecord, Usage } from './session-records.js'
import type { SessionCard, SessionContract, SessionStatus } from './session.js'
import type { Inline } from './shapes.js'
import { STAGES, STAGE_NAMES, type AnswerStage, type ModelMessage, type RequestParams, type SessionTask, type Stage, type StageAnswer } from './stages.js'

export const EXTENSION_PROTOCOL_VERSION = 1

export interface ProtocolRequest<Params, Result> {
  readonly method: string
  readonly params: z.ZodType<Params>
  readonly answers?: Result
}

export interface ProtocolNotice<Params> {
  readonly method: string
  readonly params: z.ZodType<Params>
  readonly oneWay: true
}

const request = <Result>() => <Params>(method: string, params: z.ZodType<Params>): ProtocolRequest<Params, Result> => ({ method, params })
const notice = <Params>(method: string, params: z.ZodType<Params>): ProtocolNotice<Params> => ({ method, params, oneWay: true })

export const REMOTE_STAGES: readonly Stage[] = STAGE_NAMES.filter((stage) => !STAGES[stage].sync)

const stageSchema = z.enum(STAGE_NAMES as readonly [Stage, ...Stage[]])
const optionsSchema = z.strictObject({ when: z.strictObject({ provider: z.string().min(1) }).optional() })
const nothing = z.object({})
const jsonSchema = z.record(z.string(), z.unknown())
const valuesSchema = z.record(z.string(), z.unknown())
const textsSchema = z.record(z.string(), z.string())
const storageKindSchema = z.enum(['truth', 'derived', 'placed'])
const storageEntrySchema = z.object({ kind: storageKindSchema, name: z.string() })
const sessionSchema = z.object({ sessionId: z.string() })

export const manifestOnWireSchema = z.object({
  id: z.string().regex(EXTENSION_ID_PATTERN),
  name: z.string().min(1),
  version: z.string(),
  description: z.string(),
  dependencies: z.array(z.string()).optional(),
  requires: z.array(z.string()).optional(),
  storage: z.object({ kinds: z.array(storageKindSchema) }).optional(),
  stages: z.partialRecord(stageSchema, z.object({ before: z.array(z.string()).optional(), after: z.array(z.string()).optional() })).optional(),
  texts: z.array(z.string()).optional(),
  settings: z.object({ version: z.number().int(), schema: jsonSchema }).optional(),
  secrets: z.array(extensionSecretSchema).optional(),
  provides: z.strictObject({ provider: providedProviderSchema }).optional(),
  replaces: z.array(z.string()).optional(),
})

export type ManifestOnWire = z.infer<typeof manifestOnWireSchema>

export const MANIFEST_FIELDS_NOT_REMOTE_YET = ['channels', 'provider', 'memory', 'texts'] as const satisfies readonly (keyof ExtensionManifest)[]

const stageContextSchema = z.object({ sessionId: z.string(), spaceId: z.string(), runId: z.string().nullable() })

export type StageContextOnWire = z.infer<typeof stageContextSchema>

const stageCallSchema = z.object({ registration: z.number(), stage: stageSchema, data: z.unknown(), context: stageContextSchema })

export const STAGE_ANSWER_SCHEMAS: { readonly [S in AnswerStage]: z.ZodType<StageAnswer<S>> } = {
  compact: z.strictObject({ throughMessageId: z.string().min(1), summary: z.string().min(1) }),
}

const commandCallSchema = z.object({
  registration: z.number(),
  call: z.number(),
  name: z.string(),
  args: z.array(z.string()),
  stdin: z.string(),
  context: z.object({ sessionId: z.string(), spaceId: z.string(), runId: z.string(), callId: z.string(), workdir: z.string().nullable() }),
})

export type CommandContextOnWire = z.infer<typeof commandCallSchema>['context']

export interface CommandAnswerOnWire {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

export const TO_EXTENSION = {
  initialize: request<{ readonly protocol: number; readonly manifest: ManifestOnWire }>()('initialize', z.object({ protocol: z.number(), id: z.string() })),
  activate: request<object>()('activate', z.object({ settings: valuesSchema.nullable(), texts: textsSchema })),
  ping: request<object>()('ping', nothing),
  dispose: request<object>()('dispose', nothing),
  transform: request<{ readonly patch: object | null }>()('stages/transform', stageCallSchema),
  observe: request<object>()('stages/observe', stageCallSchema),
  answer: request<{ readonly answer: object | null }>()('stages/answer', stageCallSchema),
  command: request<CommandAnswerOnWire>()('commands/run', commandCallSchema),
  providerStream: request<object>()('providers/stream', z.object({ registration: z.number(), call: z.number(), request: z.custom<ModelRequestOnWire>((value) => typeof value === 'object' && value !== null) })),
  modelText: notice('models/text', z.object({ stream: z.number(), type: z.enum(['text', 'thinking']), text: z.string() })),
  sessionRecord: notice('sessions/record', z.object({ registration: z.number(), sessionId: z.string(), record: z.custom<SealedSessionRecord>() })),
  settingsChanged: notice('settings/changed', z.object({ settings: valuesSchema, keys: z.array(z.string()) })),
  textsChanged: notice('texts/changed', z.object({ texts: textsSchema })),
} as const

export const registrationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('transform'), stage: stageSchema, options: optionsSchema }),
  z.object({ kind: z.literal('observe'), stage: stageSchema, options: optionsSchema }),
  z.object({ kind: z.literal('answer'), stage: stageSchema, options: optionsSchema.extend({ at: z.number().min(0).max(1).nullable().optional() }) }),
  z.object({ kind: z.literal('command'), name: z.string() }),
  z.object({ kind: z.literal('sessionRecords') }),
  z.object({ kind: z.literal('provider'), provider: offeredProviderSchema }),
  z.object({ kind: z.literal('modelAnswerer') }),
])

export type Registration = z.infer<typeof registrationSchema>

const modelMessagesSchema = z.custom<readonly ModelMessage[]>((value) => Array.isArray(value))

export interface CompletionOnWire {
  readonly text: string
  readonly toolCalls: readonly { readonly id: string; readonly name: string; readonly args: unknown }[]
  readonly usage: Usage
  readonly finish: 'stop' | 'tool_calls' | 'length' | 'error'
}

export interface ProcessOutcomeOnWire {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly stdout: string
  readonly stderr: string
  readonly startError: string | null
  readonly timedOut: boolean
}

type SendResult = CommandOutput<SessionContract, 'send'> | { readonly messageId: string; readonly held: true }

export const FROM_EXTENSION = {
  register: request<object>()('register', z.object({ registration: z.number(), as: registrationSchema })),
  unregister: notice('unregister', z.object({ registration: z.number() })),
  log: notice('log', z.object({ level: z.enum(['debug', 'info', 'warn', 'error']), message: z.string(), fields: valuesSchema.optional() })),

  sessionGet: request<FoldedSession>()('sessions/get', sessionSchema),
  sessionTask: request<SessionTask>()('sessions/task', sessionSchema),
  sessionStatus: request<SessionStatus>()('sessions/status', sessionSchema),
  sessionChildren: request<readonly SessionCard[]>()('sessions/children', sessionSchema),
  sessionInvalidate: notice('sessions/invalidate', z.object({ sessionId: z.string().optional() })),
  sessionList: request<readonly SessionCard[]>()('sessions/list', z.object({ spaceId: z.string().optional() })),
  sessionSpaceOf: request<string>()('sessions/spaceOf', sessionSchema),
  sessionMessages: request<readonly FoldedMessage[]>()('sessions/messagesOnBranch', sessionSchema.extend({ branchId: z.string().optional() })),
  sessionCountTokens: request<number>()('sessions/countTokens', sessionSchema.extend({ messages: z.custom<readonly ModelMessage[]>((value) => Array.isArray(value)), model: z.object({ providerId: z.string(), modelId: z.string() }).optional() })),
  sessionTextOf: request<string>()('sessions/textOf', sessionSchema.extend({ content: z.custom<Inline>((value) => value !== undefined) })),
  sessionCreate: request<{ readonly id: string }>()('sessions/create', z.custom<CommandInput<SessionContract, 'create'>>((value) => typeof value === 'object' && value !== null)),
  sessionSend: request<SendResult>()('sessions/send', sessionSchema.extend({ text: z.string(), clipAs: z.string().optional() })),
  sessionRename: request<object>()('sessions/rename', sessionSchema.extend({ title: z.string() })),
  sessionStop: request<{ readonly stopped: boolean }>()('sessions/stop', sessionSchema),
  sessionNotify: request<object>()('sessions/notify', sessionSchema.extend({ text: z.string(), attachments: z.array(z.custom<Pick<NoticeAttachment, 'path'> & Partial<NoticeAttachment>>()).optional() })),

  modelComplete: request<CompletionOnWire>()('models/complete', z.object({
    sessionId: z.string().optional(), spaceId: z.string().optional(), providerId: z.string().optional(), modelId: z.string().optional(),
    system: z.string().optional(), messages: modelMessagesSchema, purpose: z.string(), params: z.custom<RequestParams>().optional(),
    tools: z.custom<readonly OfferedTool[]>((value) => Array.isArray(value)).optional(), stream: z.number().optional(),
  })),
  modelList: request<readonly UsableModelOnWire[]>()('models/list', z.object({ sessionId: z.string().optional(), spaceId: z.string().optional() })),
  providerEvent: notice('providers/event', z.object({ call: z.number(), event: modelEventSchema })),

  ledgerRead: request<readonly SealedSessionRecord[]>()('ledger/read', sessionSchema.extend({ after: z.number().optional() })),
  ledgerAppend: request<number>()('ledger/append', sessionSchema.extend({ record: z.custom<ExtRecord>((value) => typeof value === 'object' && value !== null) })),

  secretGet: request<{ readonly value: string | null }>()('secrets/get', z.object({ name: z.string() })),

  settingsPatch: request<object>()('settings/patch', z.object({ patch: valuesSchema })),

  storageDir: request<string>()('storage/ensureDir', z.object({ kind: storageKindSchema, name: z.string().optional() })),
  storageReadJson: request<unknown>()('storage/readJson', storageEntrySchema),
  storageWriteJson: request<object>()('storage/writeJson', storageEntrySchema.extend({ value: z.unknown() })),
  storageWriteText: request<string>()('storage/writeText', storageEntrySchema.extend({ text: z.string() })),
  storageRemove: request<object>()('storage/remove', storageEntrySchema),
  storageList: request<readonly string[]>()('storage/list', z.object({ kind: storageKindSchema })),

  commandAsk: request<{ readonly allowed: boolean; readonly by: string | null }>()('commands/ask', z.object({ call: z.number(), kind: z.string(), title: z.string() })),

  processRun: request<ProcessOutcomeOnWire>()('process/run', z.object({
    command: z.string(), args: z.array(z.string()), cwd: z.string().optional(), env: textsSchema.optional(), timeoutMs: z.number().positive().optional(),
  })),

  extensionHas: request<{ readonly active: boolean }>()('extensions/has', z.object({ id: z.string() })),
  extensionCall: request<unknown>()('extensions/call', z.object({ id: z.string(), method: z.string(), input: valuesSchema })),
} as const
