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

export const computerPermissionsSchema = z.object({
  driver: z.string(),
  driverName: z.string(),
  /** 权限记在系统设置列表里的哪一项(如 CuaDriver.app);这家驱动自己管权限时为 null。 */
  grantee: z.string().nullable(),
  accessibility: z.boolean().nullable(),
  screenRecording: z.boolean().nullable(),
  /**
   * 后台点击、按键走的是哪条路:skylight 是系统私有接口(按进程投递);public 是私有接口找不到时退回的公开接口,
   * 个别 app 收不到。驱动不报(Cua、Codex 自己管)时为 null。旧后端不交这一格,读时缺了当 null。
   */
  background: z.enum(['skylight', 'public']).nullable().default(null),
  /** 问不出来时那一句为什么(驱动没起来、超时、它没有查权限的工具)。 */
  problem: z.string().nullable(),
  /** 这家驱动能不能替用户「请求授权」(让系统把它加进列表并弹出系统的授权框)。 */
  canRequest: z.boolean(),
})

export type ComputerPermissions = z.infer<typeof computerPermissionsSchema>

export const computerContract = defineContract('computer', '电脑操控(扩展 computer 的):模型经 onething 自己的一套操作看、点、输入用户 Mac 上的 app,背后的驱动可换(今天有 onething 自带、Cua Driver 与 Codex 电脑操控)。按 app 授权,发送、付款、删除这类敏感动作每次都问,YOLO 下也问;一次只许一个会话操控。', {
  commands: {
    revoke: {
      description: '撤销一个 app 的「以后不再问」(查看与操作两张表都撤),也撤掉各会话里点过的「允许」;下次用到时重新出卡。答撤销之后的状态',
      input: z.object({ app: z.string().min(1) }),
      output: z.object({ status: computerStatusSchema }),
    },
    requestPermissions: {
      description: '让此刻会用的那家驱动请系统把它的负责 app(onething 自带驱动是 onething 本身)加进辅助功能与屏幕录制两张列表,并弹出系统自己的授权框;用户在系统设置里勾不勾仍由用户自己定。只在用户按设置页的「请求授权」时调。答之后的两项权限;驱动做不到时 canRequest 为 false,答的就是只读的那一份',
      input: z.object({}),
      output: z.object({ permissions: computerPermissionsSchema.nullable() }),
    },
  },
  queries: {
    status: {
      description: '开关、设置里选的驱动(auto 或驱动 id)、当前在用的驱动、每家驱动的检测结果(按优先级从高到低)、谁占着电脑(会话 id、app、从何时起)、「以后不再问」的 app、提示(比如 mcp.servers 里也配了 Codex 电脑操控)',
      input: z.object({}),
      output: z.object({ status: computerStatusSchema }),
    },
    permissions: {
      description: '此刻会用的那家驱动(按设置挑,与 computer 命令挑的是同一家)要的两项系统权限:辅助功能与屏幕录制给没给、记在系统设置列表里的哪一项名下。只读,不弹系统的授权框;会拉起驱动(Cua 是问它的 check_permissions)。没有可用的驱动答 null;驱动自己管权限(Codex 电脑操控)时 grantee 与两项都是 null;问不出来时 problem 说为什么',
      input: z.object({}),
      output: z.object({ permissions: computerPermissionsSchema.nullable() }),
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
