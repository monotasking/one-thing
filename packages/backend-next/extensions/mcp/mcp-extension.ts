import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { mcpContract } from '@onething/contract/mcp'
import { LOAD_TOOL_ID, defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { mcpEnvironmentText } from './mcp-environment.js'
import { McpServers } from './mcp-servers.js'
import { MCP_SETTINGS_VERSION, mcpSettingsSchema, type McpSettings } from './mcp-settings.js'
import { openMcpTransport, type McpTransportOpener } from './mcp-transport.js'

const MCP_ENVIRONMENT_BLOCK = 'mcp'

export function createMcpExtension(openTransport: McpTransportOpener): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: 'mcp',
      name: 'MCP 服务器',
      version: '0.0.0',
      description: 'MCP 客户端:设置 mcp.servers(每台 id 只许 [a-z0-9_-]、可选 name、enabled 缺省开、approval 是 ask 或 auto 缺省 ask;transport stdio 带 command / args / env / cwd,http 带 url / headers)里开着的每台服务器各建一个官方 SDK 的 Client(stdio 由 SDK 自己起子进程,stderr 留最后 2000 字给断开原因;http 走 Streamable HTTP),激活时在后台连,不挡启动。连上后 tools/list 的每只远端工具登记成一只按需工具(tier on-demand,效果 mcp_call,touches 一切,不限工作目录、chat 会话也能用;问不问按这台的 approval,每次调用现读设置,改了下一次调用就按新的:ask 普通模式每次出卡,卡上多一项「这台以后自动」(答 always = 放行这一次并把这台的 approval 写成 auto;微信里只有 1 / 2),auto 普通模式不问;YOLO 下一律不问):id mcp__<服务器 id>__<工具名>,工具名里 [A-Za-z0-9_-] 以外的字符换成 _、撞名加 _2 这类后缀、超过 64 字截短,同一台服务器上的工具名重连与 list_changed 之后 id 不变;description 与 inputSchema 原样(没有说明写「<服务器名> 的 <工具名>」);集合 mcp:<服务器 id> 是这台登记上的全部工具(没有工具就不登记)。调用转发 tools/call,同一台服务器的调用串行;结果里 text 块按序拼起来、别的块各写一句「<type> 块」,isError 与服务器抛错都是结果不 ok 带原因。tools/list_changed 之后重读清单,登记 / 注销差集、定义变了的重登记、集合换成新的。服务器断开(连不上、子进程退出、连接掉了)时它的工具与集合全部注销,状态 disconnected 带一句原因、记一行 warn,别的服务器照连;不自动重连,mcp.reconnect 手动重连一台。设置一改按差集:新加的连、删掉的与关掉的断、改了连接配置的断了重连(只改 approval 不算,不断开)。每次状态或工具清单变都让环境重算并发信号 mcp.status。环境块 mcp 只挂在工具面含 tools_load 的会话上(没挑 tools_load 的会话加载不了,名字目录对它没用;清单声明 environment 阶段排在 agent 扩展之后,读的是 agent 挑完的工具面),每台配了的服务器一行:已连接(N 个工具、集合名、工具 id,超过 30 个只列前 30 加「and N more」)/ 连接中 / 断开(原因)/ 已停用,文字是英文;一台都没配不出块。服务器在一次调用途中发 elicitation/create(客户端只声明 form):空表单经这次在飞调用的 askPermission 问人(卡的标题是服务器那句原话、效果 mcp_consent、没有「这台以后自动」;不管 approval,普通模式照问,YOLO 自动答应),放行答 accept、拒绝答 decline;带字段的表单与 URL 模式 decline 记一行 info,没有在飞调用的自发询问 decline 记一行 warn。停用扩展时并行关掉全部客户端,stdio 子进程随之退出。契约 mcp:servers 查询、reconnect 命令。不做 SSE 传输、OAuth、项目 .mcp.json、已知服务器表、资源与提示词、采样、roots、自动重连。',
      settings: { version: MCP_SETTINGS_VERSION, schema: mcpSettingsSchema },
      stages: { environment: { after: ['agent'] } },
      environment: { turn: { [MCP_ENVIRONMENT_BLOCK]: '连接器' } },
    },
    async activate(api) {
      const servers = new McpServers(api, openTransport)
      api.onDispose(() => servers.close())
      api.stages.transform('environment', (environment) => {
        if (!environment.tools.includes(LOAD_TOOL_ID)) return {}
        const text = mcpEnvironmentText(servers.currentCards())
        return text === null ? {} : { promptTurn: [{ key: MCP_ENVIRONMENT_BLOCK, text }] }
      })
      await servers.apply(api.settings.get<McpSettings>().servers)
      api.settings.onChange(() => {
        servers.apply(api.settings.get<McpSettings>().servers).catch((err: unknown) => { api.log.warn('mcp settings apply failed', { err }) })
      })
      const routes = new Hono()
      routes.post('/api/mcp/servers', zValidator('json', mcpContract.queries.servers.input, invalidInput), async (c) => c.json({ servers: await servers.cards() }))
      routes.post('/api/mcp/reconnect', zValidator('json', mcpContract.commands.reconnect.input, invalidInput), async (c) => c.json({ server: await servers.reconnect(c.req.valid('json').id) }))
      api.http.mount(routes, [mcpContract])
    },
  })
}

export const mcpExtension = createMcpExtension(openMcpTransport)
