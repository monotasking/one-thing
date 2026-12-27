import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const computerDriverRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  priority: z.number(),
  available: z.boolean(),
  reason: z.string().nullable(),
})

export type ComputerDriverRow = z.infer<typeof computerDriverRowSchema>

export const computerStatusSchema = z.object({
  enabled: z.boolean(),
  driver: z.string(),
  activeDriver: z.string().nullable(),
  drivers: z.array(computerDriverRowSchema),
  holder: z.object({ sessionId: z.string(), app: z.string().nullable(), since: z.number() }).nullable(),
  alwaysView: z.array(z.string()),
  alwaysAct: z.array(z.string()),
  conflicts: z.array(z.string()),
})

export type ComputerStatus = z.infer<typeof computerStatusSchema>

export const computerContract = defineContract('computer', '电脑操控(扩展 computer 的):模型经 onething 自己的一套操作看、点、输入用户 Mac 上的 app,背后的驱动可换(今天有 Cua Driver 与 Codex 电脑操控)。按 app 授权,发送、付款、删除这类敏感动作每次都问,YOLO 下也问;一次只许一个会话操控。', {
  commands: {
    revoke: {
      description: '撤销一个 app 的「以后不再问」(查看与操作两张表都撤),也撤掉各会话里点过的「允许」;下次用到时重新出卡。答撤销之后的状态',
      input: z.object({ app: z.string().min(1) }),
      output: z.object({ status: computerStatusSchema }),
    },
  },
  queries: {
    status: {
      description: '开关、设置里选的驱动(auto 或驱动 id)、当前在用的驱动、每家驱动的检测结果(按优先级从高到低)、谁占着电脑(会话 id、app、从何时起)、「以后不再问」的 app、提示(比如 mcp.servers 里也配了 Codex 电脑操控)',
      input: z.object({}),
      output: z.object({ status: computerStatusSchema }),
    },
  },
  signals: {
    'computer.status': {
      description: '谁占着电脑变了(占着的会话 id 与正在操控的 app),或授权、驱动变了;桌面据此画「正在操控 某 app」与停止',
      payload: z.object({ holder: z.string().nullable(), app: z.string().nullable() }),
      recover: 'status',
    },
  },
  errors: {},
})

export type ComputerContract = typeof computerContract
