import { z } from 'zod'
import { defineContract } from './contract-define.js'

/**
 * **`navigate` —— 那台开着的壳的「后退 / 前进」遥控器**(2026-12-02)。
 *
 * 一句话:后端不存 tab、不认识任何一种内容;它只做三件事 ——
 *  · 记住**哪几台壳连着**、每台此刻在看哪一格(`facts` / `current`);
 *  · 把 `back` / `forward` 这两句**意图**推给壳(`navigate.requested`),等它的回执
 *    (`report`),把回执原样答给发起的人(CLI / 另一个客户端);
 *  · 没壳 / 多壳 / 超时各有具名错误。
 *
 * 壳没开 = `NAVIGATE_NO_SHELL`:这三条命令操作的是**那台正在跑的壳**,不是磁盘。
 *
 * 地址(`target`)只验形状,后端不解码 —— `<种类>:<这一种的哪一个>` 与壳里的内容地址
 * 同一套语法(`session:<id>` / `file:/abs/path` / `terminal:<id>` …)。加一种内容
 * 不用动这份契约。
 */

/** 一次 `back` / `forward` 最多等这么久。壳在跑时正常是几毫秒。 */
export const NAVIGATE_TIMEOUT_MS = 3_000

/** 内容地址。种类是开放的:后端只验「有一个小写种类名 + 冒号 + 非空路径」。 */
export const navigateTargetSchema = z
  .string()
  .min(3)
  .max(2048)
  .regex(/^[a-z][a-z0-9-]*:.+$/s, '内容地址要写成 <种类>:<这一种的哪一个>,例如 session:abc / file:/a/b.ts')

/** 壳此刻在看的那一格 —— `facts` 推的、`current` 读的是同一份。 */
export const navigateCurrentSchema = z.object({
  clientId: z.string().min(1),
  /** 那个区域(`center` / `edge:left` / `float:<id>`)。 */
  region: z.string(),
  leafId: z.string(),
  /** 焦点叶的活动格;空叶 = null。 */
  target: navigateTargetSchema.nullable(),
  /** `target` 的种类(从地址前缀来,后端不解释)。 */
  kind: z.string().nullable(),
  /** 屏上那个名字(活标题优先)。 */
  title: z.string().nullable(),
  canBack: z.boolean(),
  canForward: z.boolean(),
  at: z.number(),
})

/** 一次回退 / 前进的结果。`absent` = 那一头没有可去的地方(与壳上那颗钮禁用同一条)。 */
export const navigateReplySchema = z.object({
  outcome: z.enum(['navigated', 'absent', 'refused']),
  /** 机器可读的短词(`error` / `timeout` …)。 */
  reason: z.string().nullable(),
  detail: z.string().nullable(),
  /** 落到了哪一格(`navigated` 时非空)。 */
  target: navigateTargetSchema.nullable(),
})

export const navigateContract = defineContract(
  'navigate',
  '导航:操作**那台正在跑的壳**里「刚才看过什么」那本账 —— 后退 / 前进,以及读它此刻在看哪一格。后端不存 tab、不认识任何一种内容:'
    + `facts 由壳报上来(缓存,壳一断就作废),back / forward 推给壳、等它的回执,最多等 ${NAVIGATE_TIMEOUT_MS} 毫秒。`
    + '没有壳连着答 NAVIGATE_NO_SHELL(这三条命令操作的是屏幕,不是磁盘);连着不止一台又没点名答 NAVIGATE_AMBIGUOUS;'
    + '壳没在时限内回执答 NAVIGATE_TIMEOUT。',
  {
    commands: {
      hello: {
        description: '一台壳报到(壳在挂载时、以及后端换了地址之后各报一次)。clientId 是壳内存里的一次性随机串;capabilities 自述它认哪几种做法。答此刻在册的台数',
        input: z.object({ clientId: z.string().min(1), name: z.string(), capabilities: z.array(z.string()) }).strict(),
        output: z.object({ online: z.number().int() }),
      },
      bye: {
        description: '壳走了(关窗 / 拆卸)。它名下还等着的 back / forward 一律以 NAVIGATE_NO_SHELL 失败;它报的 facts 作废',
        input: z.object({ clientId: z.string().min(1) }).strict(),
        output: z.object({ ok: z.literal(true) }),
      },
      facts: {
        description: '壳报它此刻在看哪一格(树动了 / 切了会话 / 后退之后就报一次,壳自己 100ms 合批)。后端只缓存,不改写;同时作为 navigate.facts 信号推给别的读者',
        input: navigateCurrentSchema.strict(),
        output: z.object({ ok: z.literal(true) }),
      },
      report: {
        description: '壳回执一条 navigate.requested。requestId 不认识(已经超时 / 已经答过)答 accepted false,不报错',
        input: z.object({
          clientId: z.string().min(1),
          requestId: z.string().min(1),
          outcome: navigateReplySchema.shape.outcome,
          reason: z.string().nullable(),
          detail: z.string().nullable(),
          target: navigateTargetSchema.nullable(),
        }).strict(),
        output: z.object({ accepted: z.boolean() }),
      },
      back: {
        description: '让那台壳后退一格(与它顶栏上那颗 `<`、⌘[ 同一件事)。clientId 省略 = 唯一在线的那台;没有壳答 NAVIGATE_NO_SHELL,不止一台答 NAVIGATE_AMBIGUOUS。等到壳真的走完才答;那头没有可去的地方答 outcome absent',
        input: z.object({ clientId: z.string().min(1).optional() }).strict(),
        output: z.object({ requestId: z.string() }).extend(navigateReplySchema.shape),
      },
      forward: {
        description: '让那台壳前进一格(与 ⌘] 同一件事)。规矩与 back 逐字相同',
        input: z.object({ clientId: z.string().min(1).optional() }).strict(),
        output: z.object({ requestId: z.string() }).extend(navigateReplySchema.shape),
      },
    },
    queries: {
      current: {
        description: '那台壳此刻在看哪一格(读它最近一次 facts;壳还没报过 / 已经 bye 答 NO_SUCH_CLIENT)。clientId 省略 = 唯一在线的那台',
        input: z.object({ clientId: z.string().min(1).optional() }).strict(),
        output: navigateCurrentSchema,
      },
      clients: {
        description: '在册的壳(按报到的先后):每台的 clientId、名字、能力、最后一次报 facts 的时刻。在线 = 报到过且没说 bye',
        input: z.object({}).strict(),
        output: z.object({
          items: z.array(z.object({
            clientId: z.string(),
            name: z.string(),
            capabilities: z.array(z.string()),
            online: z.boolean(),
            lastSeenAt: z.number(),
          })),
        }),
      },
    },
    signals: {
      'navigate.requested': {
        description: '请某台壳做一下 back / forward。一次往返,不补发:掉线期间的那一条就丢了(发起的人会拿到 NAVIGATE_TIMEOUT)',
        payload: z.object({
          requestId: z.string(),
          clientId: z.string(),
          goal: z.enum(['back', 'forward']),
        }).strict(),
        recover: null,
      },
      'navigate.facts': {
        description: '某台壳在看哪一格变了(与 facts 命令同一份载荷,壳报上来之后由后端转发)',
        payload: navigateCurrentSchema,
        recover: 'current',
      },
      'navigate.client': {
        description: '一台壳报到 / 走了',
        payload: z.object({ clientId: z.string(), online: z.boolean(), at: z.number() }).strict(),
        recover: 'clients',
      },
    },
    errors: {
      NAVIGATE_NO_SHELL: '没有壳连着(桌面没开,或它还没报到):back / forward 操作的是那台开着的壳,不是磁盘',
      NAVIGATE_AMBIGUOUS: '连着不止一台壳,要指定 clientId(用 clients 查询看有哪几台)',
      NO_SUCH_CLIENT: '没有这台壳(没报到过,或已经 bye 了)',
      NAVIGATE_TIMEOUT: '壳连着,但没在时限内回执:它可能卡住了 / 正在被别的东西占着',
    },
  },
)

export type NavigateContract = typeof navigateContract
export type NavigateCurrent = z.infer<typeof navigateCurrentSchema>
export type NavigateReply = z.infer<typeof navigateReplySchema>
