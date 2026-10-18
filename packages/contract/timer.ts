import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const timerCardSchema = z.object({
  id: z.string(),
  cron: z.string(),
  timezone: z.string().nullable(),
  nextAt: z.number().nullable(),
  problems: z.array(z.string()),
})

export type TimerCard = z.infer<typeof timerCardSchema>

export const timerContract = defineContract('timer', '定时器(扩展 timer 的):设置里每条五段 cron 到点就往收件账本记一条 fired(来源 ext:timer);停机期间错过的到点不补发,只记一条 missed(载荷 { timerId })。', {
  commands: {},
  queries: {
    list: {
      description: '每条定时器的卡片,按设置里的顺序:id、cron、时区(null = 本机)、下一次到点(毫秒时间戳)、问题(cron 解析不了、时区不认识、id 重复、一年内不会到点);有问题的条目不排、nextAt 为 null,不挡别的',
      input: z.object({}),
      output: z.object({ timers: z.array(timerCardSchema) }),
    },
  },
  signals: {},
  errors: {},
})

export type TimerContract = typeof timerContract
