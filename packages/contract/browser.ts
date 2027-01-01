import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const BROWSER_TIMEOUT_MS = 30_000

export const browserOpSchema = z.enum(['tabs', 'open', 'navigate', 'back', 'read', 'scroll', 'screenshot', 'handoff', 'close', 'inspect', 'click', 'type', 'select', 'key', 'upload', 'fetch'])

/**
 * 第三期 `fetch`:替 web_fetch 用浏览器抓一页要跑脚本才出内容的网页。不是标签页 —— 桌面在一块看不见、不进标签栏的
 * 页面里打开它(匿名的内存分区,不带用户的登录状态,不存 cookie),等页面跑完脚本,交回整页 HTML,用完就关。
 */
export const browserFetchedSchema = z.object({
  /** 跳转之后最终落在的网址。 */
  url: z.string(),
  title: z.string(),
  /** 跑完脚本之后的整页 HTML(`document.documentElement.outerHTML`),桌面截到上限。 */
  html: z.string(),
})

/** 第二期的动作(会改页面的那几样):做之前先 inspect 一次,判出声与拒绝。upload 是 12-31 用户拍定放开的「传本地文件」。 */
export const BROWSER_ACT_OPS = ['click', 'type', 'select', 'key', 'upload'] as const

export const browserTabSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  /** 用户此刻在看的那一格(内置浏览器的当前标签)。 */
  active: z.boolean(),
})

export const browserLinkSchema = z.object({
  ref: z.string(),
  text: z.string(),
  href: z.string(),
})

export const browserControlSchema = z.object({
  ref: z.string(),
  role: z.string(),
  name: z.string(),
  /** 能往里输字(输入框、多行文本框、可编辑区)。旧桌面不报这一格,当作 false。 */
  editable: z.boolean().optional(),
})

/** inspect 答的元素事实:后端按它判「替用户出声」与一律拒绝,桌面不判。 */
export const browserElementSchema = z.object({
  ref: z.string(),
  tag: z.string(),
  role: z.string(),
  /** 元素对人显示的名字:aria-label、placeholder、title、按钮或链接的文字(截到 200 字)。 */
  name: z.string(),
  /** input 的 type(小写);不是 input 为空串。 */
  inputType: z.string(),
  href: z.string().nullable(),
  /** 能往里输字:input(文字类)、textarea、contenteditable。 */
  editable: z.boolean(),
  /** 密码框,或标着一次性验证码(autocomplete=one-time-code)。 */
  secret: z.boolean(),
  /** 点它会提交表单(表单里的提交按钮、input type=submit / image)。 */
  submits: z.boolean(),
  /** 在一个 form 里。 */
  inForm: z.boolean(),
  /** aria-pressed / aria-checked 的值(点赞、关注这类开关按钮常带),没有为 null。 */
  pressed: z.string().nullable(),
  disabled: z.boolean(),
  /** select 的选项文字(最多 100 个);不是 select 为空。 */
  options: z.array(z.string()),
  /** 这一页像支付页(有卡号、安全码一类的输入框):支付页只读。 */
  paymentPage: z.boolean(),
})

export const browserPageSchema = z.object({
  url: z.string(),
  title: z.string(),
  lines: z.array(z.string()),
  links: z.array(browserLinkSchema),
  controls: z.array(browserControlSchema),
  atEnd: z.boolean(),
})

export const browserRequestSchema = z.object({
  requestId: z.string(),
  clientId: z.string(),
  sessionId: z.string(),
  op: browserOpSchema,
  tabId: z.string().nullable(),
  url: z.string().nullable(),
  direction: z.enum(['down', 'up']).nullable(),
  /** inspect / click / type / select / key 作用的元素编号(read 列出的 e12 这类);key 可以不给 = 当前焦点。 */
  ref: z.string().nullable(),
  /** type 要输的字;select 要选的选项(文字或 value)。 */
  text: z.string().nullable(),
  /** type:先清空原有内容再输(缺省 true)。 */
  replace: z.boolean().nullable(),
  /** type:输完按一次回车。 */
  submit: z.boolean().nullable(),
  /** key:按键组合,如 Enter、Escape、Tab、ArrowDown、PageDown、Control+A。 */
  keys: z.string().nullable(),
  /** upload:要交给网页的本地文件(绝对路径,后端已核对过在会话工作目录里、是普通文件)。 */
  files: z.array(z.string()).nullable(),
}).strict()

export const browserReplySchema = z.object({
  tab: browserTabSchema.nullable(),
  element: browserElementSchema.nullable(),
  tabs: z.array(browserTabSchema).nullable(),
  page: browserPageSchema.nullable(),
  image: z.string().nullable(),
  problem: z.string().nullable(),
  /** 只有 `fetch` 答这一格;旧桌面不报,当作 null。 */
  fetched: browserFetchedSchema.nullable().optional(),
})

export const browserActivitySchema = z.object({
  sessionId: z.string(),
  op: browserOpSchema,
  phase: z.enum(['start', 'done', 'failed']),
  tabId: z.string().nullable(),
  url: z.string().nullable(),
  title: z.string().nullable(),
  /** 第二期的动作说的是什么:点了哪个元素、输了什么(截短)、按了什么键;别的动作为 null。 */
  detail: z.string().nullable(),
  at: z.number(),
}).strict()

export const browserContract = defineContract(
  'browser',
  'Agent 浏览器:模型的 browser 工具经这里操作桌面内置浏览器的标签页 —— 与用户同一组标签、同一份登录状态,用户看得到的它都看得到,它开的用户也看得到。桌面主进程报到(hello)后订 browser.requested,'
    + `在标签页上做完再 report 回执,最多等 ${BROWSER_TIMEOUT_MS} 毫秒。后端不存标签页、不碰浏览器;没有桌面连着答 BROWSER_NO_SHELL。`
    + '每一步另发 browser.activity,桌面据此画 agent 正在做什么。'
    + '第二期加了 click / type / select / key / upload:后端先请桌面 inspect 那个元素,按元素事实判「替用户出声」(问人,YOLO 下不问,可以本会话不再问)与一律拒绝(密码框、支付页),再请桌面去做。'
    + '第三期加了 fetch:替 web_fetch 在一块看不见、不进标签栏的匿名页面里跑完脚本,交回整页 HTML,用完就关;不碰用户的标签和登录状态。',
  {
    commands: {
      hello: {
        description: '桌面主进程报到(连上后端、后端换地址之后各报一次)。clientId 是主进程内存里的一次性随机串。答此刻在册的台数',
        input: z.object({ clientId: z.string().min(1), name: z.string() }).strict(),
        output: z.object({ online: z.number().int() }),
      },
      bye: {
        description: '桌面走了。它名下还等着的请求一律以 BROWSER_NO_SHELL 失败',
        input: z.object({ clientId: z.string().min(1) }).strict(),
        output: z.object({ ok: z.literal(true) }),
      },
      report: {
        description: '桌面回执一条 browser.requested。requestId 不认识(已超时 / 已答过)答 accepted false,不报错',
        input: z.object({ clientId: z.string().min(1), requestId: z.string().min(1) }).extend(browserReplySchema.shape).strict(),
        output: z.object({ accepted: z.boolean() }),
      },
    },
    queries: {
      clients: {
        description: '在册的桌面(按报到先后):clientId、名字、是否在线、最后一次报到的时刻',
        input: z.object({}).strict(),
        output: z.object({
          items: z.array(z.object({ clientId: z.string(), name: z.string(), online: z.boolean(), lastSeenAt: z.number() })),
        }),
      },
    },
    signals: {
      'browser.requested': {
        description: '请某台桌面在内置浏览器的一格标签上做一步。一次往返,不补发:掉线期间的那一条就丢了(工具拿到 BROWSER_TIMEOUT)',
        payload: browserRequestSchema,
        recover: null,
      },
      'browser.activity': {
        description: 'agent 浏览器的一步开始、做完或失败(打开了哪个网址、读了哪一页、点了哪个元素、输了什么)',
        payload: browserActivitySchema,
        recover: null,
      },
      'browser.client': {
        description: '一台桌面报到 / 走了',
        payload: z.object({ clientId: z.string(), online: z.boolean(), at: z.number() }).strict(),
        recover: 'clients',
      },
    },
    errors: {
      BROWSER_NO_SHELL: '没有桌面连着(桌面没开,或它还没报到):agent 浏览器住在桌面的内置浏览器里',
      BROWSER_TIMEOUT: '桌面连着,但没在时限内回执',
      NO_SUCH_CLIENT: '没有这台桌面(没报到过,或已经 bye 了)',
    },
  },
)

export type BrowserContract = typeof browserContract
export type BrowserOp = z.infer<typeof browserOpSchema>
export type BrowserTab = z.infer<typeof browserTabSchema>
export type BrowserPage = z.infer<typeof browserPageSchema>
export type BrowserRequest = z.infer<typeof browserRequestSchema>
export type BrowserReply = z.infer<typeof browserReplySchema>
export type BrowserActivity = z.infer<typeof browserActivitySchema>
export type BrowserElement = z.infer<typeof browserElementSchema>
export type BrowserFetched = z.infer<typeof browserFetchedSchema>
export type BrowserActOp = (typeof BROWSER_ACT_OPS)[number]
