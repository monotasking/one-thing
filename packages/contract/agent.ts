import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const agentKindSchema = z.enum(['chat', 'coding'])

export type AgentKind = z.infer<typeof agentKindSchema>

export const agentCardSchema = z.object({
  name: z.string(),
  builtin: z.boolean(),
  file: z.string().nullable(),
  kinds: z.array(agentKindSchema),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  tools: z.array(z.string()).nullable(),
  unknown: z.array(z.string()),
  instructions: z.string(),
  problems: z.array(z.string()),
})

export type AgentCard = z.infer<typeof agentCardSchema>

const agentActiveSchema = z.object({ chat: z.string().nullable(), coding: z.string().nullable() })

export const agentContract = defineContract('agent', 'agent 定义:扩展内置 chat 与 coding 两只缺省,用户的一个 Markdown 文件一只(frontmatter 写能用于哪种会话、模型与工具挑选,正文是指令),放在扩展自己的 truth 目录里;chat 与 coding 两种会话各有一格激活,空着就用这种会话的内置那只;激活的那只决定新一轮的模型、system 开头一段与工具面(不写工具挑选就沿用内置那只的),账本里已定的模型优先。', {
  commands: {
    activate: {
      description: '把目录里的一只 agent(名字)激活到 chat 或 coding 那一格,或传 null 让那一格回到内置那只;落在设置 agent.active 上,所有打开的会话重算环境;定义有问题(卡片的 problems 不空)或 kind 不含这一格就拒',
      input: z.object({ kind: agentKindSchema, name: z.string().min(1).nullable() }),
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
      description: '定义文件放在哪、有哪些 agent(先是两只内置、builtin 为真、file 为空,再是目录里的;卡片带模型拿到的指令原文、unknown 是挑了但登记表里没有的工具或集合、problems 是解析出的问题)、两格各激活着哪只(null = 这种会话的内置那只)',
      input: z.object({}),
      output: z.object({ dir: z.string(), active: agentActiveSchema, agents: z.array(agentCardSchema) }),
    },
  },
  signals: {},
  errors: {
    AGENT_NOT_FOUND: '目录里没有这个名字的 agent',
    AGENT_KIND_MISMATCH: '这只 agent 的 kind 不含要激活的那一格(chat / coding)',
    AGENT_INVALID: '这只 agent 的定义有问题(卡片的 problems),修好文件再激活',
  },
})

export type AgentContract = typeof agentContract
