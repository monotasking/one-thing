import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const mcpServerStatusSchema = z.enum(['connected', 'connecting', 'disconnected', 'disabled'])

export type McpServerStatus = z.infer<typeof mcpServerStatusSchema>

export const mcpServerCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  status: mcpServerStatusSchema,
  error: z.string().nullable(),
  tools: z.array(z.string()),
})

export type McpServerCard = z.infer<typeof mcpServerCardSchema>

export const mcpContract = defineContract('mcp', 'MCP 服务器(扩展 mcp 的):设置 mcp.servers 里每台开着的服务器各一个官方 SDK 客户端(stdio 或 Streamable HTTP),连上后每只远端工具是这台的一个操作,模型在 bash 里用命令 mcp-call 叫;集合 mcp:<服务器 id> 没有成员,只给 agent 的工具挑选用来限定能用哪几台。', {
  commands: {
    reconnect: {
      description: '断了重连一台:先断开,再连一次、等连接有了结果才答;答这台的卡片(连上是 connected,连不上是 disconnected 带原因)。停用的服务器什么都不做,答 disabled 的卡片',
      input: z.object({ id: z.string().min(1) }),
      output: z.object({ server: mcpServerCardSchema }),
    },
  },
  queries: {
    servers: {
      description: '设置里每台服务器的卡片,按设置里的顺序:id、名字(没配就是 id)、开没开、状态(connected / connecting / disconnected / disabled)、断开的原因(别的状态为 null)、它的操作名(按服务器给的顺序)',
      input: z.object({}),
      output: z.object({ servers: z.array(mcpServerCardSchema) }),
    },
  },
  signals: {
    'mcp.status': {
      description: '一台服务器的状态或工具清单变了(连上、断开、停用、tools/list_changed 之后)',
      payload: z.object({ id: z.string(), status: mcpServerStatusSchema, error: z.string().nullable() }),
      recover: 'servers',
    },
  },
  errors: {
    MCP_SERVER_NOT_FOUND: '设置 mcp.servers 里没有这个 id 的服务器',
  },
})

export type McpContract = typeof mcpContract
