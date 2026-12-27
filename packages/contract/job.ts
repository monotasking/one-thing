import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { JOB_STATUSES, type JobState } from './job-fold.js'
import type { SealedJobRecord, Workflow } from './job-records.js'
import type { Page } from './shapes.js'

const waitConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inbox'), source: z.string().min(1).optional(), eventKind: z.string().min(1).optional() }).strict(),
  z.object({ kind: z.literal('ledger'), sessionId: z.string().min(1), recordType: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('confirm') }).strict(),
])

const edgeSchema = z.string().min(1).nullable()

const sessionCreateSchema = z.object({
  kind: z.enum(['coding', 'chat', 'project']),
  workdir: z.string().optional(),
  parentSessionId: z.string().min(1).optional(),
  title: z.string().optional(),
}).strict()

const workflowNodeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('run'),
    session: z.union([z.object({ id: z.string().min(1) }).strict(), z.object({ create: sessionCreateSchema }).strict()]),
    message: z.string(),
    next: edgeSchema,
  }).strict(),
  z.object({
    kind: z.literal('call'),
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    system: z.string().optional(),
    prompt: z.string(),
    next: edgeSchema,
  }).strict(),
  z.object({ kind: z.literal('wait'), on: waitConditionSchema, next: edgeSchema }).strict(),
  z.object({
    kind: z.literal('fanout'),
    session: z.object({ id: z.string().min(1) }).strict(),
    from: z.union([z.literal('latest'), z.object({ messageId: z.string().min(1).nullable() }).strict()]).optional(),
    runs: z.array(z.object({
      message: z.string(),
      override: z.object({ providerId: z.string().min(1).optional(), modelId: z.string().min(1).optional() }).strict().optional(),
      title: z.string().optional(),
    }).strict()),
    next: edgeSchema,
  }).strict(),
])

export const workflowSchema: z.ZodType<Workflow> = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  start: z.string().min(1),
  nodes: z.record(z.string().min(1), workflowNodeSchema),
}).strict()

export const jobStatusSchema = z.enum(JOB_STATUSES)

export const jobCardSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  title: z.string().nullable(),
  status: jobStatusSchema,
  currentNodeId: z.string().nullable(),
  updatedAt: z.number().nullable(),
})

export type JobCard = z.infer<typeof jobCardSchema>

const jobIdInput = z.object({ jobId: z.string().min(1) })

const jobOutput = z.object({ job: jobCardSchema })

export const jobContract = defineContract('job', 'Job:活得比一轮对话长的过程。定义是一张图 Workflow(节点 run = 在会话里跑一轮、call = 调一次模型不带工具、wait = 等收件 / 等某会话账本的某类记录 / 等人确认、fanout = 在会话里一处分叉点开几条分支并行各跑一轮:from 缺省或 latest 是当前对话最后一条消息,{ messageId } 是那条消息,messageId 为 null 是从会话开头),跑起来是一个 Job,有自己的账本 jobs/<id>/ledger.jsonl;状态从账本折出来,暂停、恢复、取消、确认各是一条记录。进程重启时在跑的 run / fanout 节点记成 interrupted、永不自己重跑,resume 才从那个节点重来。', {
  commands: {
    start: {
      description: '按一份 Workflow 定义起一个 Job:校验图(start 存在、每条 next 指向存在的节点、没有环、占位符指向存在的节点、fanout 至少两条 runs、run / fanout 节点、新建会话的 parentSessionId 与 ledger 等待里写的会话存在,并且都在 Job 所在的空间里;不在的逐处写明节点、会话与它所在的空间),定义的快照与 Job 所在的空间(spaceId,不给是 default;不在清单 SPACE_NOT_FOUND、正在删 SPACE_DELETING)记进 job/created,然后立刻开始走第一个节点。Job 建的会话落在 Job 自己的空间,call 节点的模型请求也按这个空间的服务商与钥匙走;空间删的时候,它里面没结束的 Job 以 user 取消(原因写空间删了),账本留在盘上。message / prompt 里的 {{input.<字段>}} 与 {{nodes.<节点>.output}} 按字符串替换(不是字符串的输出按 JSON 写进去)。fanout 节点的输出是按 runs 顺序的数组 [{ branchId, providerId, modelId, text }],全部分支跑完才收场,任一失败节点就失败。给了 dedupeKey 时它记进 job/created:同一个发起者(user 或 ext:<id>)用同一个键起过 Job(不论那个 Job 现在什么状态),就不再起新的、也不校验这份定义,直接答那个 Job 的卡片。答这个 Job 的卡片',
      input: z.object({ workflow: workflowSchema, input: z.unknown().optional(), title: z.string().optional(), dedupeKey: z.string().min(1).optional(), spaceId: z.string().min(1).optional() }),
      output: jobOutput,
    },
    pause: {
      description: '暂停:记一条 job/paused。只在节点之间生效 —— 正在跑的 run 节点跑完、正在等的节点醒来才停,不再开下一个节点。只有 running / waiting 的 Job 能暂停',
      input: jobIdInput,
      output: jobOutput,
    },
    resume: {
      description: '恢复:记一条 job/resumed。paused 的接着走下一个节点;interrupted 的从中断的那个节点重来(run 节点预铸新的 runId,会话沿用上次那个)',
      input: jobIdInput,
      output: jobOutput,
    },
    cancel: {
      description: '取消:有开着的节点(在跑或在等)先记它的 job/node-ended { cancelled },再记 job/ended { cancelled };正在跑的 run 节点那一轮(fanout 节点的每条分支各一轮)以 system 中止,随后到的 run/end 不再改 Job。已结束的 Job 不能取消',
      input: jobIdInput,
      output: jobOutput,
    },
    confirm: {
      description: '确认:Job 正在等人确认(wait 节点 on.kind = confirm)时记 job/woke 并让这个节点完成,note 作为节点输出;不在等确认就拒',
      input: z.object({ jobId: z.string().min(1), note: z.string().optional() }),
      output: jobOutput,
    },
  },
  queries: {
    get: {
      description: '一个 Job:从账本折出来的状态(定义快照、状态、当前节点、在等什么、各节点输出、收件游标)加最近 limit 条账本记录(缺省 50,上限 200)',
      input: z.object({ jobId: z.string().min(1), limit: z.number().int().positive().optional() }),
      output: z.custom<{ job: JobState; records: readonly SealedJobRecord[] }>(),
    },
    list: {
      description: 'Job 列表,按最近更新排、游标分页(cursor 是上一页最后一个 Job 的 id);给 status 只列这一种状态的,给 spaceId 只列这个空间的(不给列所有空间的)。每张卡片:id、空间、标题、状态、当前节点、最近更新',
      input: z.object({ cursor: z.string().optional(), limit: z.number().int().positive().optional(), status: jobStatusSchema.optional(), spaceId: z.string().min(1).optional() }),
      output: z.custom<Page<JobCard>>(),
    },
  },
  signals: {},
  errors: {
    JOB_NOT_FOUND: '没有这个 Job',
    WORKFLOW_INVALID: 'Workflow 定义有问题(details.problems 逐条列出)',
    JOB_NOT_PAUSABLE: '只有 running / waiting 的 Job 能暂停',
    JOB_NOT_RESUMABLE: '只有 paused / interrupted 的 Job 能恢复',
    JOB_NOT_CANCELLABLE: '已经结束的 Job 不能取消',
    JOB_NOT_WAITING_CONFIRM: '这个 Job 现在没在等人确认',
    SPACE_NOT_FOUND: '空间清单里没有这个空间',
    SPACE_DELETING: '这个空间正在删,不能往里起 Job',
  },
})

export type JobContract = typeof jobContract
