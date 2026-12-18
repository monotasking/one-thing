import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { thinkingLevelSchema } from './models.js'

export const agentKindSchema = z.enum(['chat', 'coding', 'project', 'thread', 'channel'])

export type AgentKind = z.infer<typeof agentKindSchema>

export const agentCardSchema = z.object({
  name: z.string(),
  builtin: z.boolean(),
  file: z.string().nullable(),
  kinds: z.array(agentKindSchema),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  thinking: thinkingLevelSchema.nullable(),
  skills: z.array(z.string()).nullable(),
  tools: z.array(z.string()).nullable(),
  unknown: z.array(z.string()),
  instructions: z.string(),
  problems: z.array(z.string()),
})

export type AgentCard = z.infer<typeof agentCardSchema>

const agentActiveSchema = z.object({ chat: z.string().nullable(), coding: z.string().nullable(), project: z.string().nullable(), thread: z.string().nullable(), channel: z.string().nullable() })

export const agentContract = defineContract('agent', 'agent 定义:agent 分五种 —— chat、coding、project(项目的主聊天)、thread(项目里的线程,即带父的 coding 会话)、channel(渠道会话,即接聊天软件的那种,不论会话种类);扩展内置这五种各一只缺省,用户的一个 Markdown 文件一只(frontmatter 写能用于哪几种、模型与工具挑选,正文是指令),放在扩展自己的 truth 目录里;五种各有一格激活,空着就用这一种的内置那只;激活的那只决定新一轮的模型、system 开头一段与工具面(不写工具挑选就沿用内置那只的),账本里已定的模型优先。工具挑选里没有 tools_load 的 agent 不能按需加载:加载过的按需工具不进面,按需工具的名字目录(比如 MCP 的环境块)也不出现。', {
  commands: {
    activate: {
      description: '把目录里的一只 agent(名字)激活到 chat、coding、project、thread、channel 五格中的一格,或传 null 让那一格回到内置那只;落在设置 agent.active 上,所有打开的会话重算环境;定义有问题(卡片的 problems 不空)或 kind 不含这一格就拒;激活到 thread 那一格时,工具挑选展开后要含 thread_done 与 thread_blocked(线程靠它们在项目看板上报完成或卡住),缺一只就拒;激活的是 spaceId 那个空间的设置(不给是 default),别的空间不变',
      input: z.object({ kind: agentKindSchema, name: z.string().min(1).nullable(), spaceId: z.string().min(1).optional() }),
      output: z.object({ active: agentActiveSchema }),
    },
    reload: {
      description: '重读目录里的定义文件(新加的文件要靠它;已有文件改了自动重读)',
      input: z.object({}),
      output: z.object({ agents: z.array(agentCardSchema) }),
    },
  },
  queries: {
    list: {
      description: '定义文件放在哪、有哪些 agent(先是五只内置 chat、coding、project、thread、channel,builtin 为真、file 为空,再是目录里的;卡片带模型拿到的指令原文、tools 是工具挑选(null = 沿用这一种内置那只的;里面没有 tools_load 就不能按需加载,MCP 这类按需工具要么挑 tools_load、要么直接挑它们的集合钉成常驻)、unknown 是挑了但登记表里没有的工具或集合、problems 是解析出的问题)、五格各激活着哪只(null = 这一种的内置那只);active 是 spaceId 那个空间的(不给是 default)',
      input: z.object({ spaceId: z.string().min(1).optional() }),
      output: z.object({ dir: z.string(), active: agentActiveSchema, agents: z.array(agentCardSchema) }),
    },
    forSession: {
      description: '一个会话此刻用哪只 agent:kind 是按会话定出的那一格,name 是那只的名字,builtin 为真是内置那只(激活的那只用不了而回退的也算内置)',
      input: z.object({ sessionId: z.string().min(1) }),
      output: z.object({ kind: agentKindSchema, name: z.string(), builtin: z.boolean() }),
    },
  },
  signals: {},
  errors: {
    AGENT_NOT_FOUND: '目录里没有这个名字的 agent',
    AGENT_KIND_MISMATCH: '这只 agent 的 kind 不含要激活的那一格,或不含这个会话的种类(chat / coding / project / thread / channel)',
    AGENT_INVALID: '这只 agent 的定义有问题(卡片的 problems),修好文件再激活',
    AGENT_THREAD_TOOLS_MISSING: '激活到 thread 那一格的 agent 展开后的工具里缺 thread_done 或 thread_blocked;在 tools 里加 thread 集合',
  },
})

export type AgentContract = typeof agentContract
