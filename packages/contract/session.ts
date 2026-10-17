import { z } from 'zod'
import { defineContract } from './contract-define.js'
import type { FoldedSession } from './session-fold.js'
import type { RequestBudget, SealedSessionRecord, Usage } from './session-records.js'
import type { SessionEnvironment } from './stages.js'
import type { Page } from './shapes.js'

export type ToolOutput = { readonly text: string } | { readonly cleared: true }

export interface SessionBudget {
  readonly runId: string
  readonly requestIndex: number
  readonly budget: RequestBudget
  readonly usage: Usage | null
}

export const sessionKindSchema = z.enum(['chat', 'coding'])

export const sessionCardSchema = z.object({
  id: z.string(),
  kind: sessionKindSchema,
  title: z.string().nullable(),
  workdir: z.string().nullable(),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  archived: z.boolean(),
  deleted: z.boolean(),
  createdAt: z.number().nullable(),
  updatedAt: z.number().nullable(),
  lastSeq: z.number(),
})

export type SessionCard = z.infer<typeof sessionCardSchema>

export const permissionCardSchema = z.object({
  sessionId: z.string(),
  runId: z.string(),
  requestId: z.string(),
  toolCallId: z.string().nullable(),
  title: z.string(),
  effects: z.array(z.string()),
})

export type PermissionCard = z.infer<typeof permissionCardSchema>

export const partChunkSignalSchema = z.object({
  sessionId: z.string(),
  runId: z.string(),
  requestIndex: z.number(),
  partIndex: z.number(),
  kind: z.enum(['text', 'reasoning', 'image', 'tool_input']),
  text: z.string(),
  seq: z.number(),
  tool: z.object({ id: z.string(), name: z.string() }).optional(),
})

export const inFlightSchema = z.object({
  runId: z.string(),
  parts: z.array(z.object({ requestIndex: z.number(), partIndex: z.number(), kind: z.enum(['text', 'reasoning', 'image', 'tool_input']), text: z.string(), tool: z.object({ id: z.string(), name: z.string() }).optional() })),
}).nullable()

export type InFlight = z.infer<typeof inFlightSchema>

const sessionIdInput = z.object({ sessionId: z.string().min(1) })

const attachmentInputSchema = z.union([
  z.object({ path: z.string().min(1) }).strict(),
  z.object({ name: z.string().min(1), mime: z.string().min(1), data: z.base64() }).strict(),
])

export const sessionContract = defineContract('session', '会话:建、发消息、中止、答权限卡;读会话列表、折出来的会话、账本记录、环境、待答的卡、在飞的半截回复。', {
  commands: {
    create: {
      description: '建一个会话,返回它的 id。kind 不给就按有没有 workdir 定:coding 必须带 workdir,chat 不许带',
      input: z.object({ id: z.string().min(1).optional(), kind: sessionKindSchema.optional(), title: z.string().optional(), workdir: z.string().optional(), providerId: z.string().optional(), modelId: z.string().optional() }),
      output: z.object({ id: z.string() }),
    },
    send: {
      description: '发一条用户消息;会话正忙就并入当前轮。attachments 每项是 { path }(绝对路径,记成引用)或 { name, mime, data }(data 是 base64,写一次进会话的 files/ 再记成引用);任何一项不合格整条拒,不记消息、不开轮',
      input: z.object({ sessionId: z.string().min(1), text: z.string(), messageId: z.string().min(1).optional(), attachments: z.array(attachmentInputSchema).optional() }),
      output: z.object({ messageId: z.string(), runId: z.string(), steered: z.boolean() }),
    },
    abort: {
      description: '中止正在跑的一轮',
      input: sessionIdInput,
      output: z.object({ aborted: z.boolean() }),
    },
    respondPermission: {
      description: '答一张权限卡',
      input: z.object({ sessionId: z.string().min(1), requestId: z.string().min(1), decision: z.enum(['allow', 'deny']) }),
      output: z.object({ answered: z.boolean() }),
    },
  },
  queries: {
    list: {
      description: '会话列表,按最近更新排,游标分页',
      input: z.object({ cursor: z.string().optional(), limit: z.number().int().positive().optional() }),
      output: z.custom<Page<SessionCard>>(),
    },
    get: {
      description: '折出来的会话(消息、元数据、权限、扩展节点)',
      input: sessionIdInput,
      output: z.custom<FoldedSession>(),
    },
    ledger: {
      description: '账本记录,从某个 seq 之后',
      input: z.object({ sessionId: z.string().min(1), after: z.number().int().nonnegative().optional() }),
      output: z.custom<{ records: readonly SealedSessionRecord[] }>(),
    },
    environment: {
      description: '会话环境:下一次 TurnSetup 读的那一份',
      input: sessionIdInput,
      output: z.custom<SessionEnvironment>(),
    },
    pendingPermissions: {
      description: '待答的权限卡',
      input: sessionIdInput,
      output: z.array(permissionCardSchema),
    },
    inFlight: {
      description: '在飞那一轮已收到但还没结束的块(断线重连补半截回复)',
      input: sessionIdInput,
      output: inFlightSchema,
    },
    toolOutput: {
      description: '一次工具调用的完整输出;送给模型的那份封顶 32KB,完整的只在对话进行中保留,会话关掉就清',
      input: z.object({ sessionId: z.string().min(1), callId: z.string().min(1) }),
      output: z.custom<ToolOutput>(),
    },
    budget: {
      description: '最近一次模型请求的上下文预算:system 按段、环境消息、工具按条(带来源)、历史按角色、图片与 PDF 附件按个各占多少字符与估算 token,加服务商报回的真实用量',
      input: sessionIdInput,
      output: z.custom<SessionBudget | null>(),
    },
  },
  signals: {
    'part.chunk': { description: '流式块', payload: partChunkSignalSchema, recover: 'inFlight' },
    'session.environment-changed': { description: '会话环境变了', payload: z.object({ sessionId: z.string() }), recover: 'environment' },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    RUN_REJECTED: '这一轮被扩展拒发',
    NO_PENDING_PERMISSION: '没有这张待答的卡',
    CODING_WITHOUT_WORKDIR: 'coding 会话必须带工作目录',
    CHAT_WITH_WORKDIR: 'chat 会话不带工作目录;要工作目录就建 coding 会话',
    ATTACHMENT_PATH_NOT_ABSOLUTE: '附件路径必须是绝对路径(相对路径与 ~ 由客户端自己解析)',
    ATTACHMENT_NOT_FOUND: '附件不存在或读不了',
    ATTACHMENT_IS_DIRECTORY: '附件是目录',
    ATTACHMENT_TOO_LARGE: '附件超过 32MB',
    ATTACHMENT_TYPE_UNSUPPORTED: '这种文件模型看不了',
    ATTACHMENT_TEXT_TOO_LARGE: '文本附件超过 256KB:放进工作目录让模型用 read 读,或拆小',
    ATTACHMENT_UNSUPPORTED_BY_MODEL: '会话当前的模型看不了这种附件(图片或 PDF):换一个看得了的模型再发',
  },
})

export type SessionContract = typeof sessionContract
