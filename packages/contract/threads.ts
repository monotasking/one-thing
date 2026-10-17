import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const threadStatusSchema = z.enum(['running', 'waiting-approval', 'blocked', 'completed', 'failed', 'idle'])

export type ThreadStatus = z.infer<typeof threadStatusSchema>

export const threadRowSchema = z.object({
  id: z.string(),
  ordinal: z.number().int(),
  title: z.string().nullable(),
  status: threadStatusSchema,
  reason: z.string().optional(),
  summary: z.string().optional(),
  since: z.number().nullable(),
  lastRunOutcome: z.enum(['completed', 'failed', 'aborted']).nullable(),
})

export type ThreadRow = z.infer<typeof threadRowSchema>

export const threadsContract = defineContract('threads', '项目里的线程:每个线程(项目下的 coding 子会话)的状态从核心事实(在跑、待答的权限卡、上一轮收场)与线程自己的声明(ext/threads/status:blocked / completed,用户在界面点完成或重开也写这一条)推出来;看板按会话查,状态一变发 threads.status 信号。', {
  commands: {
    setStatus: {
      description: '用户在界面标一个线程:completed 记一条 ext/threads/status { state: completed, by: user }(可带 summary);reopened 记 { state: reopened, by: user },之前的声明作废,线程回到按事实推的状态。答这个线程现在的看板行',
      input: z.object({ threadId: z.string().min(1), state: z.enum(['completed', 'reopened']), summary: z.string().optional() }),
      output: z.object({ thread: threadRowSchema }),
    },
  },
  queries: {
    board: {
      description: '一个项目的看板:项目 id 与标题,全部没删的线程按短号排(状态、blocked 与 failed 的原因、completed 的摘要、声明落账的时刻 since、上一轮收场)',
      input: z.object({ sessionId: z.string().min(1) }),
      output: z.object({ project: z.object({ id: z.string(), title: z.string().nullable() }), threads: z.array(threadRowSchema) }),
    },
  },
  signals: {
    'threads.status': {
      description: '一个线程的状态变了(线程第一次被看到也发一次)',
      payload: z.object({ projectId: z.string(), threadId: z.string(), status: threadStatusSchema, reason: z.string().optional() }),
      recover: 'board',
    },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    NOT_A_PROJECT: '这个会话不是 project 会话,没有看板',
    NOT_A_THREAD: '这个会话不是项目里的线程(没有父会话)',
  },
})

export type ThreadsContract = typeof threadsContract
