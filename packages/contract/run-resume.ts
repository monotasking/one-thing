import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const RUN_RESUME_SOURCE = 'ext:run-resume'

export const runResumeBookingSchema = z.object({ sessionId: z.string(), runId: z.string(), at: z.number() })

export type RunResumeBooking = z.infer<typeof runResumeBookingSchema>

const sessionIds = z.array(z.string().min(1)).min(1)

export const runResumeContract = defineContract('runResume', '接着做(扩展 run-resume 的):一轮出错停下以后,往那个会话里发一句「继续」(来源 ext:run-resume,界面把它画成一条用户消息),已经写了的内容留着。可以现在就发,也可以约在一个时刻发(比如额度恢复的时候)。约好的落在盘上:后端重启后接着等,错过了时刻就补上。约好以后这个会话又跑了别的、换了模型、归档或删掉,这一约自己作废', {
  commands: {
    now: {
      description: '现在就让这几个会话接着做,约好的一并取消。最后一轮不是出错停下的会话跳过;答真发了的那几个',
      input: z.strictObject({ sessionIds }),
      output: z.object({ resumed: z.array(z.string()) }),
    },
    book: {
      description: '约这几个会话在 at(毫秒时间戳)接着做;约过的换成新的时刻。最后一轮不是出错停下的会话跳过;答真约上了的那几条',
      input: z.strictObject({ sessionIds, at: z.number().int().positive() }),
      output: z.object({ bookings: z.array(runResumeBookingSchema) }),
    },
    cancel: {
      description: '取消这几个会话约好的;答真取消了的那几个',
      input: z.strictObject({ sessionIds }),
      output: z.object({ cancelled: z.array(z.string()) }),
    },
  },
  queries: {
    list: {
      description: '现在约着的,每个会话最多一条:runId 是出错停下的那一轮,at 是到时候的毫秒时间戳',
      input: z.strictObject({}),
      output: z.object({ bookings: z.array(runResumeBookingSchema) }),
    },
  },
  signals: {
    'run-resume.changed': { description: '约着的变了(约上、取消、作废、到点发了),带的是变完以后的全部', payload: z.object({ bookings: z.array(runResumeBookingSchema) }), recover: 'list' },
  },
  errors: { SESSION_NOT_FOUND: '没有这个会话,或它已删除' },
})

export type RunResumeContract = typeof runResumeContract
