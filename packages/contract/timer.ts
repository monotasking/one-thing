import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const timerMessageSchema = z.object({ sessionId: z.string().min(1), text: z.string() })

export const timerProposalRefSchema = z.object({ sessionId: z.string().min(1), callId: z.string().min(1) })

export const TIMER_PROPOSE_TOOL = 'automation_propose'

export const TIMER_PROPOSAL_DISMISSED_RECORD = 'ext/timer/proposal-dismissed'

export interface TimerProposalDismissed {
  readonly callId: string
}

export const timerCardSchema = z.object({
  id: z.string(),
  cron: z.string(),
  timezone: z.string().nullable(),
  nextAt: z.number().nullable(),
  problems: z.array(z.string()),
  workflow: z.boolean(),
  lastJobId: z.string().nullable(),
  message: timerMessageSchema.nullable(),
  proposal: timerProposalRefSchema.nullable(),
  paused: z.boolean(),
  missedAt: z.number().nullable(),
})

export type TimerCard = z.infer<typeof timerCardSchema>

export const timerContract = defineContract('timer', '定时器(扩展 timer 的):设置里每条五段 cron 到点就往收件账本记一条 fired(来源 ext:timer);停机期间错过的到点不补发,只记一条 missed(载荷 { timerId })。设置里配了 workflow 的定时器,每条 fired 落账后起一个 Job(输入是设置里的 input 加 timerId、scheduledAt),同一条 fired 只起一个;missed 不起。;定时器按空间分(设置 timer.timers 每个空间一份,fired / missed 的载荷带 spaceId),list 列一个空间的(spaceId 不给是 default)', {
  commands: {
    create: {
      description: '建一条自动化:到点往一个会话里发 text 那句话,让它跑一轮。给 sessionId 就用那个会话(已经有自动化的整条换掉);不给就新建一个会话(coding;不给 workdir 就在家目录的 onething 文件夹里给它建一个以标题命名的空文件夹当工作目录,取消自动化或删会话时文件夹留着),title 不给就取 text 开头那一句,settings 与 session.create 的同义。cron 五段,timezone 不给 = 本机时区。一个会话最多一条自动化,它的 id 就是会话 id。proposal 是 AI 摆的那张卡(哪个会话的哪次工具调用),从卡上建的带上它',
      input: z.strictObject({
        text: z.string(), cron: z.string(), timezone: z.string().min(1).optional(), sessionId: z.string().min(1).optional(),
        spaceId: z.string().min(1).optional(), workdir: z.string().optional(), title: z.string().optional(), settings: z.record(z.string().min(1), z.unknown()).optional(),
        proposal: timerProposalRefSchema.optional(),
      }),
      output: timerCardSchema,
    },
    update: {
      description: '改一条自动化:只改给了的格子。paused true 是暂停(到点不跑,也不算错过),false 是接着按时间跑;改 cron 或接着跑都从此刻起算',
      input: z.strictObject({ sessionId: z.string().min(1), text: z.string().optional(), cron: z.string().optional(), timezone: z.string().min(1).nullable().optional(), paused: z.boolean().optional() }),
      output: timerCardSchema,
    },
    remove: {
      description: '取消一条自动化,会话留着,变回普通会话。会话被删时它的自动化自己跟着没,归档时自己暂停',
      input: z.strictObject({ sessionId: z.string().min(1) }),
      output: z.object({ removed: z.boolean() }),
    },
    runNow: {
      description: '不等到点,现在就跑一次(暂停着也能跑),不影响下一次到点',
      input: z.strictObject({ sessionId: z.string().min(1) }),
      output: z.object({ accepted: z.literal(true) }),
    },
    dismissProposal: {
      description: 'AI 摆的那张自动化卡片,用户点了「不用了」:在那个会话的账本里记一条 ext/timer/proposal-dismissed,重开还在',
      input: timerProposalRefSchema.strict(),
      output: z.object({ dismissed: z.literal(true) }),
    },
  },
  queries: {
    list: {
      description: '每条定时器的卡片,按设置里的顺序:id、cron、时区(null = 本机)、下一次到点(毫秒时间戳)、问题(cron 解析不了、时区不认识、id 重复、一年内不会到点)、配没配 workflow、最近一次起的 Job 的 id(没起过为 null);有问题的条目不排、nextAt 为 null,不挡别的',
      input: z.object({ spaceId: z.string().min(1).optional() }),
      output: z.object({ timers: z.array(timerCardSchema) }),
    },
  },
  signals: {},
  errors: {
    TEXT_EMPTY: '要做什么是空的',
    CRON_INVALID: '时间不对:cron 解析不了、时区不认识,或一年内不会到点',
    AUTOMATION_NOT_FOUND: '这个会话没有自动化',
    SESSION_NOT_FOUND: '没有这个会话,或它已删除',
    THREAD_NOT_ALLOWED: '线程不能设自动化,要设就设在它的父会话上',
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
  },
})

export type TimerContract = typeof timerContract
