import { z } from 'zod'
import { defineContract } from './contract-define.js'

/**
 * **`api-spy` —— 假装成 OpenAI / Anthropic 的接口,把请求摆出来看**(2026-12-04)。
 *
 * 一句话:它自己听一个本地端口(`127.0.0.1`,端口是设置里的一格),收两种线上形状 ——
 * OpenAI Chat Completions(`POST /v1/chat/completions`)与 Anthropic Messages
 * (`POST /v1/messages`)—— 把系统提示词、工具描述、消息按可读的形状记下来,
 * 再答一句「已记录」,让客户端这一轮正常收场。它**不转发**给真服务商、不改写请求。
 *
 * 抓到的请求落在扩展自己的 derived 存储里(全局一份 `captures.json`,环形表,
 * 条数上限也是设置里的一格),重启后端还在,只有清空才没;界面在同一个端口上
 * (`GET /`),所以 curl / 浏览器都能看。开着 / 关着由设置
 * `api-spy.enabled` 决定;关着时那个端口不监听。
 *
 * 契约这一侧只给「别的客户端」用(桌面设置页、CLI):读状态、读抓到的请求、清空、
 * 开 / 关。抓包的线上入口(`/v1/*`)不走这份契约,也不认 Bearer token ——
 * 它要能被任意一个只认 OpenAI / Anthropic 地址的客户端直接指过来。
 */

export const API_SPY_PROTOCOLS = ['openai-chat', 'anthropic-messages'] as const
export type ApiSpyProtocol = (typeof API_SPY_PROTOCOLS)[number]

export const apiSpyBlockSchema = z.object({
  kind: z.enum(['text', 'image', 'tool_use', 'tool_result', 'thinking', 'other']),
  /** 文本内容(工具调用 / 工具结果里放可读的那一份)。 */
  text: z.string().nullable(),
  /** `tool_use` 的工具名。 */
  name: z.string().nullable(),
  /** 工具调用 id(`tool_use` 的 id / `tool_result` 的 tool_use_id)。 */
  id: z.string().nullable(),
  /** 一句短的补充(图片的 mime、错误标记……)。 */
  detail: z.string().nullable(),
  /** 结构化内容(工具入参、图片源、认不出的块原样)。 */
  json: z.unknown().nullable(),
})

export type ApiSpyBlock = z.infer<typeof apiSpyBlockSchema>

export const apiSpyMessageSchema = z.object({
  role: z.string(),
  blocks: z.array(apiSpyBlockSchema),
})

export type ApiSpyMessage = z.infer<typeof apiSpyMessageSchema>

export const apiSpyToolSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** 参数 schema 原样(OpenAI 的 `parameters` / Anthropic 的 `input_schema`)。 */
  inputSchema: z.unknown().nullable(),
})

export type ApiSpyTool = z.infer<typeof apiSpyToolSchema>

export const apiSpyCaptureSummarySchema = z.object({
  id: z.string(),
  at: z.number(),
  protocol: z.enum(API_SPY_PROTOCOLS),
  model: z.string(),
  stream: z.boolean(),
  messageCount: z.number().int(),
  toolCount: z.number().int(),
  systemChars: z.number().int(),
  /** 系统提示词的头一段(列表里认人用)。 */
  systemPreview: z.string(),
})

export type ApiSpyCaptureSummary = z.infer<typeof apiSpyCaptureSummarySchema>

export const apiSpyCaptureSchema = apiSpyCaptureSummarySchema.extend({
  /** 系统提示词(OpenAI 的 system / developer 消息拼起来;Anthropic 的 `system`)。 */
  system: z.string(),
  tools: z.array(apiSpyToolSchema),
  messages: z.array(apiSpyMessageSchema),
  /** 只留下几格不敏感的请求头(客户端名、协议版本);认证头一律不记。 */
  headers: z.record(z.string(), z.string()),
  requestBytes: z.number().int(),
  /** 原始请求体的 JSON(太长时截断)。 */
  raw: z.string(),
  rawTruncated: z.boolean(),
})

export type ApiSpyCapture = z.infer<typeof apiSpyCaptureSchema>

const baseUrlSchema = z.string().nullable()

export const apiSpyContract = defineContract(
  'api-spy',
  'API 观测台:把一只客户端(Claude Code、任何 OpenAI / Anthropic SDK)指到本机的一个端口,看它这一轮发来的系统提示词、工具描述与消息。'
    + '设置 `api-spy` 管开关、端口与保留条数;开着时那个端口上的 `GET /` 就是观测界面,`POST /v1/chat/completions`、`POST /v1/messages`'
    + '是伪装的两个入口(不认 Bearer token,收到就记一条、答一句已记录)。这里的三条查询 / 两条命令走主后端的契约面,给桌面与 CLI;'
    + '关着时端口不监听,`status` 的 `running` 是 false。',
  {
    commands: {
      setEnabled: {
        description: '开 / 关观测台(写设置 `api-spy.enabled`)。开着 = 那个端口开始监听;关掉 = 端口立刻停止监听,已经抓到的请求留在盘上直到清空',
        input: z.object({ enabled: z.boolean() }).strict(),
        output: z.object({ enabled: z.boolean() }),
      },
      clear: {
        description: '清空已经抓到的请求(不动设置、不动端口)',
        input: z.object({}).strict(),
        output: z.object({ cleared: z.number().int() }),
      },
    },
    queries: {
      status: {
        description: '此刻的开关、监听状态、真实端口与两个客户端的地址;监听失败时 error 是原因原话(多半是端口被占)。captures 是此刻留着的条数',
        input: z.object({}).strict(),
        output: z.object({
          enabled: z.boolean(),
          running: z.boolean(),
          port: z.number().int(),
          baseUrl: baseUrlSchema,
          openaiBaseUrl: baseUrlSchema,
          anthropicBaseUrl: baseUrlSchema,
          error: z.string().nullable(),
          captures: z.number().int(),
          maxCaptures: z.number().int(),
        }),
      },
      captures: {
        description: '抓到的请求(新的在前),只有列表要的那几格;正文用 capture 查询按 id 取',
        input: z.object({}).strict(),
        output: z.object({ items: z.array(apiSpyCaptureSummarySchema) }),
      },
      capture: {
        description: '一条请求的全文:系统提示词、工具、消息、几格请求头与原始 JSON',
        input: z.object({ id: z.string().min(1) }).strict(),
        output: apiSpyCaptureSchema,
      },
    },
    signals: {},
    errors: {
      NO_SUCH_CAPTURE: '没有这一条抓包(记晚了 / 已经被条数上限挤掉 / 已经清空)',
    },
  },
)

export type ApiSpyContract = typeof apiSpyContract
