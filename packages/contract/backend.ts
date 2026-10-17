import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const backendContract = defineContract('backend', '后端进程本身:状态、关机。', {
  commands: {
    shutdown: {
      description: '让后端收尾退出(与 SIGTERM 同一条路)',
      input: z.object({}),
      output: z.object({ ok: z.literal(true) }),
    },
  },
  queries: {
    status: {
      description: '后端进程的状态与装了哪些扩展',
      input: z.object({}),
      output: z.object({
        pid: z.number(),
        startedAt: z.number(),
        storeRoot: z.string(),
        extensions: z.array(z.object({ id: z.string(), status: z.enum(['loaded', 'active', 'inactive', 'unmet']), reason: z.string().nullable() })),
        contracts: z.array(z.string()),
      }),
    },
  },
  signals: {},
  errors: {},
})

export type BackendContract = typeof backendContract
