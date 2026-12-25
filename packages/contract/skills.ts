import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const skillScopeSchema = z.enum(['onething', 'user', 'project'])

export type SkillScope = z.infer<typeof skillScopeSchema>

export const skillCardSchema = z.object({
  name: z.string(),
  description: z.string(),
  location: z.string(),
  scope: skillScopeSchema,
  shadowed: z.boolean(),
  disabled: z.boolean(),
  license: z.string().nullable(),
  compatibility: z.string().nullable(),
  metadata: z.record(z.string(), z.string()),
  allowedTools: z.string().nullable(),
  command: z.string().nullable(),
})

export type SkillCard = z.infer<typeof skillCardSchema>

export const skillProblemSchema = z.object({
  location: z.string(),
  level: z.enum(['warning', 'error']),
  message: z.string(),
})

export type SkillProblem = z.infer<typeof skillProblemSchema>

export const skillsListingSchema = z.object({ skills: z.array(skillCardSchema), problems: z.array(skillProblemSchema) })

export type SkillsListing = z.infer<typeof skillsListingSchema>

const workdirInput = z.object({ workdir: z.string().min(1).optional() })

export const skillsContract = defineContract('skills', 'skill(扩展 skills 的,格式以 Agent Skills 开放规范 agentskills.io 为准):onething 层扫 <store>/skills,用户层扫 ~/.agents/skills 与 ~/.claude/skills,项目层扫 <工作目录>/.agents/skills 与 <工作目录>/.claude/skills,每个目录下直接含 SKILL.md 的子目录是一只 skill。', {
  commands: {
    refresh: {
      description: '重扫一遍:onething 层、用户层、已经打开过的每个工作目录,加上入参里的 workdir;有变化的让会话的内存重算。答 workdir 那一份清单,形状同 list',
      input: workdirInput,
      output: skillsListingSchema,
    },
    setEnabled: {
      description: '打开或关掉几只 onething 层或用户层的 skill(按名字)。关掉的不再列给模型看,对所有会话与 agent 生效,会话或 agent 点了名的也不列;文件不动,项目目录里的同名 skill 照常列。记在设置 skills 一节的 disabled。关的时候名字要在这两层里;开的时候文件已经没了的也收。答这两层的清单,形状同 list',
      input: z.object({ names: z.array(z.string().min(1)).min(1), enabled: z.boolean() }),
      output: skillsListingSchema,
    },
  },
  queries: {
    list: {
      description: '这个工作目录(不给 = 只看 onething 层与用户层)下能用的 skill 与诊断。skills 依次列 onething 层、用户层、项目层,同一层按扫到的先后(.agents 先于 .claude,目录名按字典序);每只答 frontmatter 里的名字、说明、SKILL.md 的路径(location)、层、shadowed(被同名的盖掉了,模型看不到它;项目层盖 onething 层,onething 层盖用户层)、disabled(在设置里关掉了,模型看不到它;项目层的不会是 true)、选填字段 license / compatibility / metadata / allowedTools(allowed-tools 原文,不生效)、command(登记成的命令名,在 bash 里能直接叫;只有 onething 层的会有,不是工具、关掉了或没登记上是 null)。problems 是诊断:error 是没加载(读不到、没有 frontmatter、YAML 解析不了、description 缺了或是空的、文件超过 1MB),warning 是照样加载了但不合规范(名字与目录名不同、超长、用了小写字母数字连字符以外的字符,description 超过 1024 字,compatibility 超过 500 字,metadata 不是字符串表)、被同名的盖掉了、或 onething 层的写了 metadata.onething-command 却没能登记成命令(名字和已有的命令相同、路径指到目录外)',
      input: workdirInput,
      output: skillsListingSchema,
    },
  },
  signals: {},
  errors: {
    SKILL_NOT_FOUND: 'onething 层与用户层没有这个名字的 skill',
  },
})

export type SkillsContract = typeof skillsContract
