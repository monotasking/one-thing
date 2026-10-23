import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const timerCardSchema = z.object({
  id: z.string(),
  cron: z.string(),
  timezone: z.string().nullable(),
  nextAt: z.number().nullable(),
  problems: z.array(z.string()),
  workflow: z.boolean(),
  lastJobId: z.string().nullable(),
})

export type TimerCard = z.infer<typeof timerCardSchema>

export const timerContract = defineContract('timer', '定时器(扩展 timer 的):设置里每条五段 cron 到点就往收件账本记一条 fired(来源 ext:timer);停机期间错过的到点不补发,只记一条 missed(载荷 { timerId })。设置里配了 workflow 的定时器,每条 fired 落账后起一个 Job(输入是设置里的 input 加 timerId、scheduledAt),同一条 fired 只起一个;missed 不起。;定时器按空间分(设置 timer.timers 每个空间一份,fired / missed 的载荷带 spaceId),list 列一个空间的(spaceId 不给是 default)', {
  commands: {},
  queries: {
    list: {
      description: '每条定时器的卡片,按设置里的顺序:id、cron、时区(null = 本机)、下一次到点(毫秒时间戳)、问题(cron 解析不了、时区不认识、id 重复、一年内不会到点)、配没配 workflow、最近一次起的 Job 的 id(没起过为 null);有问题的条目不排、nextAt 为 null,不挡别的',
      input: z.object({ spaceId: z.string().min(1).optional() }),
      output: z.object({ timers: z.array(timerCardSchema) }),
    },
  },
  signals: {},
  errors: {
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
  },
})

export type TimerContract = typeof timerContract
