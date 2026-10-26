import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const backgroundCommandSchema = z.object({
  sessionId: z.string(),
  number: z.number(),
  command: z.string(),
  pid: z.number(),
  outputFile: z.string(),
  startedAt: z.number(),
  status: z.enum(['running', 'exited']),
  exitCode: z.number().nullable(),
  signal: z.string().nullable(),
  endedAt: z.number().nullable(),
})

export type BackgroundCommand = z.infer<typeof backgroundCommandSchema>

export const backgroundOutputSignalSchema = z.object({
  sessionId: z.string(),
  number: z.number(),
  seq: z.number(),
  text: z.string(),
})

const sessionInput = z.object({ sessionId: z.string().min(1) }).strict()

export const backgroundContract = defineContract('background', '后台命令:bash 带 background: true 起的、还在跑或已经退出的命令,按会话编号(从 1 数);登记在后端内存里,不落会话账本,后端重启后从空开始。这里给用户手动清理用:列出、停一个、清一个会话。', {
  commands: {
    stop: {
      description: '停掉一条后台命令:整组杀掉(SIGKILL),等它退出再答;已经退出的照原样答 stopped false',
      input: sessionInput.extend({ number: z.number().int().positive() }).strict(),
      output: z.object({ stopped: z.boolean(), command: backgroundCommandSchema }),
    },
    clear: {
      description: '清掉一个会话的后台命令:在跑的先停掉,然后删掉条目与它们的输出文件;给 exitedOnly: true 只清已经退出的(在跑的不动);答停了几条、删了几条',
      input: sessionInput.extend({ exitedOnly: z.boolean().optional() }).strict(),
      output: z.object({ stopped: z.number(), removed: z.number() }),
    },
  },
  queries: {
    list: {
      description: '列出后台命令,按会话、编号排;给 sessionId 只列那个会话的',
      input: z.object({ sessionId: z.string().min(1).optional() }).strict(),
      output: z.object({ items: z.array(backgroundCommandSchema) }),
    },
  },
  signals: {
    'background.output': { description: '后台命令跑着时的实时原始输出(终端里的原样输出,带颜色与光标控制),约 16ms 一批、每条命令的 seq 从 1 数;不落账,掉线期间的不补,去掉颜色的纯文字一直写在它的输出文件里', payload: backgroundOutputSignalSchema, recover: null },
  },
  errors: {
    BACKGROUND_NOT_FOUND: '这个会话没有这个编号的后台命令(清掉了、会话删了,或后端重启过)',
  },
})

export type BackgroundContract = typeof backgroundContract
