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
  /** 有会话在操控时,桌面要不要在那个会话里自动打开操控画面(设置 computer.miniWindow)。旧后端不交这一格,读时缺了当 true。 */
  miniWindow: z.boolean().default(true),
  /** 设置 computer.liveView:操控画面开着时每秒约 5 帧刷新(第四期)。旧后端不交,读时缺了当 false(那时只有每一步一帧)。 */
  liveView: z.boolean().default(false),
  /** 设置 computer.screenCursor:把 onething 的鼠标也画到真屏幕上(第四期,缺省关)。旧后端不交,读时缺了当 false。 */
  screenCursor: z.boolean().default(false),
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
  /** 权限记在系统设置列表里的哪一项(onething 自带驱动是 onething);这家驱动自己管权限时为 null。 */
  grantee: z.string().nullable(),
  accessibility: z.boolean().nullable(),
  screenRecording: z.boolean().nullable(),
  /**
   * 后台点击、按键走的是哪条路:skylight 是系统私有接口(按进程投递);public 是私有接口找不到时退回的公开接口,
   * 个别 app 收不到。驱动不报时为 null。旧后端不交这一格,读时缺了当 null。
   */
  background: z.enum(['skylight', 'public']).nullable().default(null),
  /** 问不出来时那一句为什么(驱动没起来、超时、它没有查权限的工具)。 */
  problem: z.string().nullable(),
  /** 这家驱动能不能替用户「请求授权」(让系统把它加进列表并弹出系统的授权框)。 */
  canRequest: z.boolean(),
})

export type ComputerPermissions = z.infer<typeof computerPermissionsSchema>

const pixelPointSchema = z.object({ x: z.number(), y: z.number() })

/**
 * 一帧截图在屏幕上的位置:左上角原点(屏幕点,原点在主屏左上角)与「一个像素几个点」。
 * 屏幕点 = 原点 + 像素 × 每像素点数;两帧之间换算鼠标位置、把鼠标画到真屏幕上都靠它。
 */
export const computerFrameGeometrySchema = z.object({ origin: pixelPointSchema, pointsPerPixel: z.number() })

export type ComputerFrameGeometry = z.infer<typeof computerFrameGeometrySchema>

/**
 * 电脑操控的一步,给小窗口画用(第三期)。坐标都是「这一帧截图上的像素」:桌面只要把截图铺开、按同一个比例摆鼠标,
 * 不用知道屏幕点、窗口原点这些。截图本身不在这里,用 frame 的编号去 computer.frame 取。
 */
export const computerActivitySchema = z.object({
  /** 这一步的序号,从 1 起、只增;桌面按它丢掉晚到的旧信号。 */
  seq: z.number().int(),
  sessionId: z.string(),
  app: z.string(),
  /**
   * look 看了一眼;before 动作之前(鼠标先滑过去,画在上一帧上);asking 等你确认这一步(敏感动作);
   * after 动作之后(新的一帧,带核对结果);refused 没做(你拒了、超时、被拦);failed 驱动出错。
   */
  phase: z.enum(['look', 'before', 'asking', 'after', 'refused', 'failed']),
  /** 动作的种类(click、type……);look 时为 null。 */
  action: z.string().nullable(),
  /** 这一步在做什么,一句人话(「点「发送」」「输入 12 个字」)。 */
  text: z.string(),
  /** 画在哪一帧上;这个 app 还没有截图时为 null。 */
  frame: z.number().int().nullable(),
  /** 那一帧的像素宽高。 */
  size: z.object({ width: z.number(), height: z.number() }).nullable(),
  /** 那一帧在屏幕上的位置(第四期);桌面在实时帧上、在真屏幕上画鼠标时据此换算。旧后端不交,读时缺了当 null。 */
  geometry: computerFrameGeometrySchema.nullable().default(null),
  /**
   * 这一帧截下时,窗口上面压着别的窗口的那几块(屏幕点,不是帧上的像素)。作用点落在里面时,
   * 「真屏幕上的 onething 鼠标」不画:画出来会落在挡着它的那个 app 上。
   */
  covers: z.array(z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })).default([]),
  /** 鼠标停在哪(按坐标或按元素的动作);输入、按键这类没有作用点的为 null,桌面让鼠标留在上一个位置。 */
  point: pixelPointSchema.nullable(),
  /** 按元素操作时那个元素的框。 */
  box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).nullable(),
  /** 拖拽的终点。 */
  to: pixelPointSchema.nullable(),
  button: z.enum(['left', 'right', 'middle']).nullable(),
  /** 点几下(双击是 2)。 */
  count: z.number().int().nullable(),
  /** 输入的字(截到 40 个字;密码框不会走到这里)。 */
  typed: z.string().nullable(),
  /** 按键,如 cmd+s。 */
  keys: z.string().nullable(),
  direction: z.enum(['up', 'down', 'left', 'right']).nullable(),
  /** after 那一步驱动自己核对的结果。 */
  effect: z.enum(['changed', 'unchanged', 'unverifiable']).nullable(),
  at: z.number(),
})

export type ComputerActivity = z.infer<typeof computerActivitySchema>

export const computerFrameSchema = z.object({
  id: z.number().int(),
  sessionId: z.string(),
  app: z.string(),
  mime: z.string(),
  /** 截图字节,base64。 */
  data: z.string(),
  width: z.number(),
  height: z.number(),
  /** 这一帧在屏幕上的位置(第四期)。旧后端不交,读时缺了当 null。 */
  origin: pixelPointSchema.nullable().default(null),
  pointsPerPixel: z.number().nullable().default(null),
  /** 实时画面的帧(第四期);每一步那一帧为 false。 */
  live: z.boolean().default(false),
})

export type ComputerFrame = z.infer<typeof computerFrameSchema>

export const computerContract = defineContract('computer', '电脑操控(扩展 computer 的):模型经 onething 自己的一套操作看、点、输入用户 Mac 上的 app,背后的驱动按登记表选(今天只有 onething 自带一家,第四期删了 Cua Driver 与 Codex 电脑操控)。按 app 授权,发送、付款、删除这类敏感动作每次都问,YOLO 下也问;一次只许一个会话操控。', {
  commands: {
    revoke: {
      description: '撤销一个 app 的「以后不再问」(查看与操作两张表都撤),也撤掉各会话里点过的「允许」;下次用到时重新出卡。答撤销之后的状态',
      input: z.object({ app: z.string().min(1) }),
      output: z.object({ status: computerStatusSchema }),
    },
    live: {
      description: '操控画面开着、想看实时画面(第四期):on 为 true 时后端每秒约截 5 帧被操控的那扇窗口,每帧发一次信号 computer.live;要一直看就每隔两三秒再说一次(5 秒没再说就自己停,桌面窗关了、崩了也不会一直截下去),看完说 on: false。只在有会话占着电脑、设置 liveView 开着、驱动截得了单帧时才截;帧只在内存里,不落盘、不交给模型。答此刻截不截(running)与为什么不截(reason:off 设置关了、idle 没人占着电脑、unsupported 这家驱动做不到)',
      input: z.object({ on: z.boolean() }),
      output: z.object({ running: z.boolean(), reason: z.enum(['off', 'idle', 'unsupported']).nullable() }),
    },
    requestPermissions: {
      description: '让此刻会用的那家驱动请系统把它的负责 app(onething 自带驱动是 onething 本身)加进辅助功能与屏幕录制两张列表,并弹出系统自己的授权框;用户在系统设置里勾不勾仍由用户自己定。只在用户按设置页的「请求授权」时调。答之后的两项权限;驱动做不到时 canRequest 为 false,答的就是只读的那一份',
      input: z.object({}),
      output: z.object({ permissions: computerPermissionsSchema.nullable() }),
    },
  },
  queries: {
    status: {
      description: '开关、设置里选的驱动(auto 或驱动 id)、当前在用的驱动、每家驱动的检测结果(按优先级从高到低)、谁占着电脑(会话 id、app、从何时起)、「以后不再问」的 app、提示(今天总是空的,留给以后的驱动报冲突)',
      input: z.object({}),
      output: z.object({ status: computerStatusSchema }),
    },
    frame: {
      description: '小窗口要画的一帧截图(第三期):computer.activity 里 frame 那个编号。帧只在后端内存里留最近几张,不落盘、不交给模型;过期了答 null',
      input: z.object({ id: z.number().int() }),
      output: z.object({ frame: computerFrameSchema.nullable() }),
    },
    activity: {
      description: '最近那一步(computer.activity 最后一条);小窗口刚打开、断线重连时用它对齐。没有过答 null',
      input: z.object({}),
      output: z.object({ activity: computerActivitySchema.nullable() }),
    },
    apps: {
      description: '此刻会用的那家驱动列得出的 app(正在运行的与装在应用目录里的):设置页往「不许操控」名单里加 app 时给候选用。会拉起驱动;没有可用的驱动答 null',
      input: z.object({}),
      output: z.object({ apps: z.array(z.object({ name: z.string(), bundleId: z.string().nullable(), running: z.boolean() })).nullable() }),
    },
    permissions: {
      description: '此刻会用的那家驱动(按设置挑,与 computer 命令挑的是同一家)要的两项系统权限:辅助功能与屏幕录制给没给、记在系统设置列表里的哪一项名下。只读,不弹系统的授权框;会拉起驱动。没有可用的驱动答 null;驱动自己管权限时 grantee 与两项都是 null;问不出来时 problem 说为什么',
      input: z.object({}),
      output: z.object({ permissions: computerPermissionsSchema.nullable() }),
    },
  },
  signals: {
    'computer.status': {
      description: '谁占着电脑变了(占着的会话 id 与正在操控的 app),或授权、驱动、设置变了;桌面据此画「正在操控 某 app」与停止,并按 miniWindow 决定要不要在那个会话里自动打开操控画面',
      payload: z.object({ holder: z.string().nullable(), app: z.string().nullable(), miniWindow: z.boolean().optional(), screenCursor: z.boolean().optional() }),
      recover: 'status',
    },
    'computer.activity': {
      description: '电脑操控走了一步(看、动作之前、等你确认、动作之后、没做、出错),带作用点与元素框(按帧截图上的像素);桌面会话里的操控画面据此画 onething 自己的鼠标、点击波纹与输入气泡。截图不在信号里,按 frame 编号用 computer.frame 取',
      payload: computerActivitySchema,
      recover: 'activity',
    },
    'computer.live': {
      description: '实时画面截到了新的一帧(第四期,只在桌面说过 live on 之后,每秒约 5 次):帧编号与它属于哪个会话、哪个 app;图用 computer.frame 取。编号和每一步的帧同一条序列,只增',
      payload: z.object({ frame: z.number().int(), sessionId: z.string(), app: z.string() }),
      recover: null,
    },
  },
  errors: {},
})

export type ComputerContract = typeof computerContract
