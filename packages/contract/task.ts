import { z } from 'zod'
import { defineContract } from './contract-define.js'
import type { TaskMemory, TaskOpen, TaskSettings } from './stages.js'

export const TASK_STATES = ['running', 'waiting', 'sleeping', 'ended'] as const

export const taskRowSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  sessionId: z.string().nullable(),
  branchId: z.string().nullable(),
  spaceId: z.string(),
  program: z.string(),
  label: z.string(),
  state: z.enum(TASK_STATES),
  waitingOn: z.object({ kind: z.string(), label: z.string(), since: z.number() }).nullable(),
  doing: z.string().nullable(),
  end: z.object({ outcome: z.enum(['completed', 'failed', 'stopped', 'lost']), code: z.number().nullable(), summary: z.string().nullable() }).nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
})

export type TaskRow = z.infer<typeof taskRowSchema>

export type TaskState = TaskRow['state']

export type TaskEnd = NonNullable<TaskRow['end']>

export type TaskWaitingOn = NonNullable<TaskRow['waitingOn']>

export const settingRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.unknown(),
  summary: z.string(),
  source: z.object({ kind: z.string(), label: z.string() }),
  note: z.string().nullable(),
})

export type SettingRow = z.infer<typeof settingRowSchema>

export interface TaskDescription {
  readonly row: TaskRow
  readonly settings: TaskSettings | null
  readonly settingRows: readonly SettingRow[] | null
  readonly open: TaskOpen | null
  readonly memory: TaskMemory | null
}

export const taskContract = defineContract('task', '进程:正在跑、在等、睡着的东西都列在一张表里,只读。现在有三种程序:session 是一个会话(同一会话里另一条分支在跑时单列一行),command 是一条后台命令,workflow 是一个 Job。表只在后端内存里,每次问时从会话账本、后台命令、Job 账本现算,不另存;要停、要改,仍用各自的命令', {
  commands: {},
  queries: {
    list: {
      description: '进程表,每个进程一行,父在前、子跟在后面。program 是跑的什么程序;parentId 是谁的(线程的父是项目,后台命令的父是会话,没有是 null);state:running 在跑,waiting 在等(waitingOn 写等什么、从什么时候起),sleeping 会话没事做,ended 已退出;doing 是会话此刻在干什么;end 是怎么收场的(睡着的会话写上一轮的,后端起来后还没打开过的会话是 null)。id:会话是会话 id,分支是 <会话 id>/<分支 id>,后台命令是 <会话 id>#<编号>,Job 是 Job id。归档与删掉的会话、收场了的 Job 不列;退出了的后台命令列到被清掉为止。给 spaceId 只列那个空间的,给 parentId 只列它的直接子进程,给 state 只列那种状态的',
      input: z.object({ spaceId: z.string().min(1).optional(), parentId: z.string().min(1).optional(), state: z.enum(TASK_STATES).optional() }).strict(),
      output: z.object({ items: z.array(taskRowSchema) }),
    },
    describe: {
      description: '看一个进程:row 是它在进程表里的那一行(归档、删掉、收场了的也答);settings 是它的设置此刻的值(模型、思考、工作目录、YOLO、工具……;扩展登记的格子在 values 里);settingRows 一格设置一行,写明值从哪来:source.kind 是 own(会话自己填的)、creation-default(新建时的缺省)、parent(项目的)、preset(agent 带的)、space(空间的缺省)、model(这个模型的缺省)、default(缺省),扩展可以另给;note 是要说明的话,比如自己填的那个用不了、换成了什么,没有是 null。改设置用 session.configure;open 是它手里拿着的(现在只有后台命令);memory 是下一次请求里的说明:system 各段与每轮开头的环境块。后四样只有会话有,别的程序是 null。各段由谁放进去看 session.memorySources,拼好的成品看 session.requestPreview',
      input: z.object({ id: z.string().min(1) }).strict(),
      output: z.custom<TaskDescription>(),
    },
  },
  signals: {
    'task.changed': { description: '一个会话的设置、打开表或内存变了。只是跑起来、停下来、开始等,不发这个:那些看账本记录', payload: z.object({ id: z.string() }), recover: 'describe' },
  },
  errors: {
    TASK_NOT_FOUND: '没有这个进程',
  },
})

export type TaskContract = typeof taskContract
