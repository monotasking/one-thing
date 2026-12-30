import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const BROWSER_TIMEOUT_MS = 30_000

export const BROWSER_AGENT_PROFILE = 'agent'

export const browserOpSchema = z.enum(['tabs', 'open', 'navigate', 'back', 'read', 'scroll', 'screenshot', 'handoff', 'close'])

export const browserTabSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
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
}).strict()

export const browserReplySchema = z.object({
  tab: browserTabSchema.nullable(),
  tabs: z.array(browserTabSchema).nullable(),
  page: browserPageSchema.nullable(),
  image: z.string().nullable(),
  problem: z.string().nullable(),
})

export const browserActivitySchema = z.object({
  sessionId: z.string(),
  op: browserOpSchema,
  phase: z.enum(['start', 'done', 'failed']),
  tabId: z.string().nullable(),
  url: z.string().nullable(),
  title: z.string().nullable(),
  at: z.number(),
}).strict()

export const browserContract = defineContract(
  'browser',
  'Agent 浏览器:模型的 browser 工具经这里操作桌面内置浏览器里 agent 身份的标签页。桌面主进程报到(hello)后订 browser.requested,'
    + `在标签页上做完再 report 回执,最多等 ${BROWSER_TIMEOUT_MS} 毫秒。后端不存标签页、不碰浏览器;没有桌面连着答 BROWSER_NO_SHELL。`
    + '每一步另发 browser.activity,桌面据此画 agent 正在做什么。',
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
        description: '请某台桌面在 agent 身份的标签页上做一步。一次往返,不补发:掉线期间的那一条就丢了(工具拿到 BROWSER_TIMEOUT)',
        payload: browserRequestSchema,
        recover: null,
      },
      'browser.activity': {
        description: 'agent 浏览器的一步开始、做完或失败(打开了哪个网址、读了哪一页)',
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
