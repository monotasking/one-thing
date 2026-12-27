import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const HISTORY_COMPACT_MANUAL_REASON = 'manual'

export const historyCompactContract = defineContract('historyCompact', '上下文压缩(扩展 history-compact 的):自动压在每次模型请求前按阈值做(view 变换,没有命令);这里是手动压一次。', {
  commands: {
    compact: {
      description: `立刻把一个会话的一条分支(branchId 不给 = 当前对话)压一次,不看阈值:原样保留最近 4 轮,之前的全部压掉。压法就是这个会话本来的那种(设置 strategy 按会话种类配,缺省 chat / coding 请会话自己的模型写四节摘要,project 由程序写目录、不请模型);设置里 enabled 关着(只关自动压)也照样能手动压。压完记一条 session/compacted,和自动压的一样(by ext:history-compact),多一格 reason: '${HISTORY_COMPACT_MANUAL_REASON}'(自动压的没有这一格);之后这条分支的每一轮都从这个落点接着,别的分支照旧用它们自己那条链上最近的压缩。这个会话有轮在跑(任何一条分支)时拒(SESSION_RUNNING,压到一半起了一轮也拒),什么都不记;压到一半会话有了新动静(比如刚起又收场的一轮自己压过、落点更靠后了),照开始时那份历史算的落点已经不合法,答 COMPACT_STALE(「会话刚有新动静,再压一次」),什么都不记;这条分支上只有 4 轮或更少(压过的从上次落点之后数)答 NOTHING_TO_COMPACT;摘要请求失败(网络、服务端、回空)、压完最近 4 轮加摘要仍不低于阈值、会话的模型不在模型目录里都答 COMPACT_FAILED,什么都不记、会话照旧(和自动压失败即停同一条规矩,只是这里停的是这条命令、不是一轮)。同一个会话的手动压缩一次一个,后到的等前一个做完再按那时的历史算。答落点 throughMessageId、写进去的摘要或目录 summary 与用的压法 strategy`,
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1).optional() }),
      output: z.object({ throughMessageId: z.string(), summary: z.string(), strategy: z.enum(['summary', 'index']) }),
    },
  },
  queries: {},
  signals: {},
  errors: {
    SESSION_NOT_FOUND: '没有这个会话,或它已删除',
    BRANCH_NOT_FOUND: '这个会话里没有这条分支',
    SESSION_RUNNING: '这个会话有轮在跑:等它收场或先中止再压',
    COMPACT_STALE: '会话刚有新动静,照开始时那份历史算的落点已经不合法;什么都没记,再压一次',
    NOTHING_TO_COMPACT: '最近 4 轮原样保留:这条分支上只有 4 轮或更少(压过的从上次落点之后数),没有可压的',
    COMPACT_FAILED: '压缩失败:摘要请求没成(网络、服务端、回空)、压完仍不低于阈值,或会话的模型不在模型目录里;什么都没记',
  },
})

export type HistoryCompactContract = typeof historyCompactContract
