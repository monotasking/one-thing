import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const agentCardSchema = z.object({
  name: z.string(),
  file: z.string(),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  tools: z.array(z.string()).nullable(),
  instructionChars: z.number().int(),
})

export type AgentCard = z.infer<typeof agentCardSchema>

export const agentContract = defineContract('agent', 'agent 定义:一个 Markdown 文件一只(frontmatter 写模型与工具清单,正文是指令),放在扩展自己的 truth 目录里;激活的那只决定新一轮的模型、system 开头一段与工具面,账本里已定的模型优先。', {
  commands: {
    activate: {
      description: '激活一只 agent(名字),或传 null 取消;落在设置 agent.active 上,所有打开的会话重算环境',
      input: z.object({ name: z.string().min(1).nullable() }),
      output: z.object({ active: z.string().nullable() }),
    },
    reload: {
      description: '重读目录里的定义文件(新加的文件要靠它;已有文件改了自动重读)',
      input: z.object({}),
      output: z.object({ agents: z.array(agentCardSchema) }),
    },
  },
  queries: {
    list: {
      description: '定义文件放在哪、有哪些 agent、哪只激活着',
      input: z.object({}),
      output: z.object({ dir: z.string(), active: z.string().nullable(), agents: z.array(agentCardSchema) }),
    },
  },
  signals: {},
  errors: {
    AGENT_NOT_FOUND: '目录里没有这个名字的 agent',
  },
})

export type AgentContract = typeof agentContract
