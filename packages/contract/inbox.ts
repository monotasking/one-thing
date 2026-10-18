import { z } from 'zod'
import { defineContract } from './contract-define.js'
import type { SealedInboxRecord } from './inbox-records.js'
import type { Page } from './shapes.js'

export const inboxContract = defineContract('inbox', '收件账本:外部世界来的事(定时器到点、消息、webhook……)由各事件源记进一本应用级的账,Job 的 wait 与 workflow 的触发读它;这里只读。', {
  commands: {},
  queries: {
    list: {
      description: '收件账本的记录,按 seq 升序、游标分页:after 是上一页最后一条的 seq(不给从头读),nextCursor 是下一页要传的 after(没有下一页为 null);已归档的 event/received 与 event/missed 不列,ledger/opened 与 event/archived 照列',
      input: z.object({ after: z.number().int().nonnegative().optional(), limit: z.number().int().positive().optional() }),
      output: z.custom<Page<SealedInboxRecord>>(),
    },
  },
  signals: {},
  errors: {},
})

export type InboxContract = typeof inboxContract
