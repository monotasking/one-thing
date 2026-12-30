import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const skillScopeSchema = z.enum(['onething', 'user', 'project', 'builtin'])

export type SkillScope = z.infer<typeof skillScopeSchema>

export const skillAutoSchema = z.enum(['on', 'off', 'unavailable'])

export type SkillAuto = z.infer<typeof skillAutoSchema>

export const skillToolSchema = z.object({
  auto: skillAutoSchema,
  secrets: z.array(z.object({ name: z.string(), filled: z.boolean() })),
})

export type SkillTool = z.infer<typeof skillToolSchema>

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
  tool: skillToolSchema.nullable(),
})

export type SkillCard = z.infer<typeof skillCardSchema>

export const skillProblemSchema = z.object({
  location: z.string(),
  scope: skillScopeSchema,
  level: z.enum(['warning', 'error']),
  message: z.string(),
})

export type SkillProblem = z.infer<typeof skillProblemSchema>

export const skillsListingSchema = z.object({ skills: z.array(skillCardSchema), problems: z.array(skillProblemSchema) })

export type SkillsListing = z.infer<typeof skillsListingSchema>

const toolSecretInput = { skill: z.string().min(1), name: z.string().min(1) }

const workdirInput = z.object({ workdir: z.string().min(1).optional() })

export const skillsContract = defineContract('skills', 'skill(扩展 skills 的,格式以 Agent Skills 开放规范 agentskills.io 为准):onething 层扫 <store>/skills 与 <store>/extensions,用户层扫 ~/.agents/skills 与 ~/.claude/skills,项目层扫 <工作目录>/.agents/skills 与 <工作目录>/.claude/skills,每个目录下直接含 SKILL.md 的子目录是一只 skill;另有随 onething 自带的一层(builtin)。', {
  commands: {
    refresh: {
      description: '重扫一遍:onething 层、用户层、已经打开过的每个工作目录,加上入参里的 workdir;有变化的让会话的内存重算。答 workdir 那一份清单,形状同 list',
      input: workdirInput,
      output: skillsListingSchema,
    },
    setEnabled: {
      description: '打开或关掉几只 onething 层、用户层或自带的 skill(按名字)。关掉的不再列给模型看,对所有会话与 agent 生效,会话或 agent 点了名的也不列;文件不动,项目目录里的同名 skill 照常列。记在设置 skills 一节的 disabled。关的时候名字要在这几层里;开的时候文件已经没了的也收。答这几层的清单,形状同 list',
      input: z.object({ names: z.array(z.string().min(1)).min(1), enabled: z.boolean() }),
      output: skillsListingSchema,
    },
    setSecret: {
      description: '给一只工具填一把密钥(skill 是 onething 层的名字,name 要写在它的 metadata.onething-secrets 里),已经有的换掉。存进加密的凭证池,按 skill 目录的真实路径加密钥名存,换一个目录就拿不到;只写不读,哪个接口都不交出原文。答 onething 层与用户层的清单,形状同 list',
      input: z.object({ ...toolSecretInput, value: z.string().trim().min(1) }),
      output: skillsListingSchema,
    },
    clearSecret: {
      description: '清掉一只工具的一把密钥;本来就没填也算成功。答的同 setSecret',
      input: z.object(toolSecretInput),
      output: skillsListingSchema,
    },
    setAuto: {
      description: '打开或关掉一只工具的自动运行。打开就是信任它目录里现在的内容,内容变了就不算数、重新问;关掉以后每次运行都问。答的同 setSecret',
      input: z.object({ skill: z.string().min(1), auto: z.boolean() }),
      output: skillsListingSchema,
    },
  },
  queries: {
    list: {
      description: '这个工作目录(不给 = 不看项目层)下能用的 skill 与诊断。skills 依次列 onething 层、用户层、自带的、项目层,同一层按扫到的先后(.agents 先于 .claude,目录名按字典序);每只答 frontmatter 里的名字、说明、SKILL.md 的路径(location)、层、shadowed(被同名的盖掉了,模型看不到它;项目层盖 onething 层,onething 层盖用户层,这几层都盖自带的)、disabled(在设置里关掉了,模型看不到它;项目层的不会是 true)、选填字段 license / compatibility / metadata / allowedTools(allowed-tools 原文,不生效)、command(登记成的命令名,在 bash 里能直接叫;只有 onething 层的会有,不是工具、关掉了或没登记上是 null)、tool(只有 onething 层写了 metadata.onething-command 的有,没登记上的也有,别的是 null:auto 是自动运行开着、关着,或者文件太多、有指向目录的符号链接所以开不了;secrets 是它声明要用的密钥名与填了没有,凭证池锁着时都答没填)。problems 每条带它在哪一层(scope)。problems 是诊断:error 是没加载(读不到、没有 frontmatter、YAML 解析不了、description 缺了或是空的、文件超过 1MB),warning 是照样加载了但不合规范(名字与目录名不同、超长、用了小写字母数字连字符以外的字符,description 超过 1024 字,compatibility 超过 500 字,metadata 不是字符串表)、被同名的盖掉了、或 onething 层的写了 metadata.onething-command 却没能登记成命令(名字和已有的命令相同、路径指到目录外、密钥名不能当环境变量名)',
      input: workdirInput,
      output: skillsListingSchema,
    },
  },
  signals: {},
  errors: {
    SKILL_NOT_FOUND: '没有这个名字的 skill:setEnabled 在 onething 层、用户层与自带的里找,别的命令只在 onething 层的工具里找',
    SKILL_SECRET_UNKNOWN: '这只工具没有声明要用这把密钥',
    SKILL_NOT_TRUSTABLE: '这只工具不能自动运行:目录里的文件太多,或者有指向目录的符号链接',
    CREDENTIALS_LOCKED: '凭证池已锁定,密钥存不进去',
  },
})

export type SkillsContract = typeof skillsContract
