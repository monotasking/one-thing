import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { mcpContract } from '@onething/contract/mcp'
import { BASH_TOOL_ID, defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { MCP_CALL_TEXT_FILE } from './mcp-call.js'
import { mcpClientExports } from './mcp-client-export.js'

export type { McpClientExports, McpOpenedClient, McpOpenClientOptions } from './mcp-client-export.js'
export type { McpServerSettings, McpStdioServerSettings } from './mcp-settings.js'
import { MCP_MANUAL_STORAGE, MCP_MANUAL_TEXT_FILE } from './mcp-manual.js'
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
      description: 'MCP 客户端:设置 mcp.servers(每台 id 只许 [a-z0-9_-]、可选 name、enabled 缺省开、approval 是 ask 或 auto 缺省 ask;transport stdio 带 command / args / env / cwd,http 带 url / headers)里开着的每台服务器各建一个官方 SDK 的 Client(stdio 由 SDK 自己起子进程,stderr 留最后 2000 字给断开原因;http 走 Streamable HTTP),激活时在后台连,不挡启动。连上后 tools/list 的每只远端工具是这台的一个操作,模型在 bash 里用命令 mcp-call 叫(命令经 api.commands 登记,配了至少一台才登记;只有带 bash 的会话用得了):连上时与操作清单变了时给每台生成一份说明 ext/mcp/derived/<服务器 id>/SKILL.md(全部操作连参数,超过 12000 字只列操作名与一句话;这个目录工具读它不问人),从设置里拿掉的那台删掉;mcp-call 列服务器,mcp-call <服务器 id> <操作> --help 是一个操作的,mcp-call <服务器 id> <操作> --参数 值 执行;参数按 inputSchema 转类型(数组写 a,b 或 JSON),也能用 --json 给整个对象,--json - 从标准输入读。参数先用 SDK 自带的 ajv 按 inputSchema 查,不对就退出码 1、附上那个操作的用法,不发给服务器也不问人;schema 编译不了的不查。问不问按这台的 approval,每次调用现读设置,改了下一次就按新的:ask 普通模式每次出卡(效果 mcp_call,标题是服务器、操作与参数开头),卡上多一项「这台以后自动」(答 always = 放行这一次并把这台的 approval 写成 auto),auto 普通模式不问,YOLO 一律不问;命令转到后台之后不能再问人,那一次不执行。同一台服务器的调用串行;结果里 text 块按序拼起来、别的块各写一句「<type> 块」,isError 与服务器抛错都是退出码 1 带原因。每台配了的服务器登记一个没有成员的集合 mcp:<服务器 id>:agent 定义的 tools 里写了哪几台,那个会话就只看得到哪几台,一台都没写就全看得到。tools/list_changed 之后重读清单。服务器断开(连不上、子进程退出、连接掉了)时状态 disconnected 带一句原因、记一行 warn,别的服务器照连;不自动重连,mcp.reconnect 手动重连一台。设置一改按差集:新加的连、删掉的与关掉的断、改了连接配置的断了重连(只改 approval 不算,不断开)。每次状态或工具清单变都让会话的内存重算并发信号 mcp.status。环境块 mcp 只挂在工具面含 bash 的会话上(清单声明 memory 阶段排在 agent 扩展之后),开头一句怎么用,每台看得到的服务器一条:已连接的写成 skill 条目(name、description 是操作数与名字,超过 30 个只列前 30 加「and N more」、location 是那份 SKILL.md、command)/ 连接中、断开(原因)、已停用各一行;一台都没配不出块。服务器在一次调用途中发 elicitation/create(客户端只声明 form):空表单在那次还没答完的调用里问人(卡的标题是服务器那句原话、效果 mcp_consent、没有「这台以后自动」;不管 approval,普通模式照问,YOLO 自动答应),放行答 accept、拒绝答 decline;带字段的表单与 URL 模式 decline 记一行 info,没有在飞调用的自发询问 decline 记一行 warn。停用扩展时并行关掉全部客户端,stdio 子进程随之退出。契约 mcp:servers 查询、reconnect 命令。exports 交出 openClient(服务器配置, { onElicit }):别的扩展借这里的传输与客户端起一只自己的连接(不进 mcp.servers、不生成说明、不登记命令),询问由借用方自己答,连接断了回调一句原因;另交 configured()(只读的 mcp.servers);computer 扩展的 Codex 驱动用它们。不做 SSE 传输、OAuth、项目 .mcp.json、已知服务器表、资源与提示词、采样、roots、自动重连。',
      settings: { version: MCP_SETTINGS_VERSION, schema: mcpSettingsSchema },
      storage: { kinds: [MCP_MANUAL_STORAGE] },
      texts: [MCP_CALL_TEXT_FILE, MCP_MANUAL_TEXT_FILE],
      stages: { memory: { after: ['agent'] } },
      memory: { turn: { [MCP_ENVIRONMENT_BLOCK]: '连接器' } },
    },
    async activate(api) {
      api.permissions.openStorageForReading(MCP_MANUAL_STORAGE)
      const servers = new McpServers(api, openTransport)
      api.onDispose(() => servers.close())
      api.stages.transform('memory', ({ settings }) => {
        const visible = settings.tools.includes(BASH_TOOL_ID) ? servers.visible(settings.toolNames) : []
        if (visible.length === 0) return {}
        return { turn: [{ key: MCP_ENVIRONMENT_BLOCK, text: [api.texts.section(MCP_CALL_TEXT_FILE, 'environment'), ...visible.map((server) => server.entry())].join('\n') }] }
      })
      await servers.apply(api.settings.get<McpSettings>().servers)
      api.settings.onChange(() => {
        servers.apply(api.settings.get<McpSettings>().servers).catch((err: unknown) => { api.log.warn('mcp settings apply failed', { err }) })
      })
      const routes = new Hono()
      routes.post('/api/mcp/servers', zValidator('json', mcpContract.queries.servers.input, invalidInput), async (c) => c.json({ servers: await servers.cards() }))
      routes.post('/api/mcp/reconnect', zValidator('json', mcpContract.commands.reconnect.input, invalidInput), async (c) => c.json({ server: await servers.reconnect(c.req.valid('json').id) }))
      api.http.mount(routes, [mcpContract])
      return mcpClientExports(api, openTransport)
    },
  })
}

export const mcpExtension = createMcpExtension(openMcpTransport)
