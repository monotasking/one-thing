import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { jobStatusSchema } from './job.js'

const MODEL_COMPARE_MIN_MODELS = 2

const modelRefSchema = z.object({ providerId: z.string().min(1), modelId: z.string().min(1) }).strict()

export const modelCompareAnswerSchema = z.object({ providerId: z.string(), modelId: z.string(), text: z.string().nullable() })

export const MODEL_COMPARE_RECORD = {
  started: 'ext/model-compare/started',
  forked: 'ext/model-compare/forked',
  ended: 'ext/model-compare/ended',
} as const

export interface ModelCompareStarted {
  readonly jobId: string
  readonly fromMessageId: string | null
  readonly models: readonly { readonly providerId: string; readonly modelId: string }[]
}

export interface ModelCompareForked {
  readonly jobId: string
  readonly branchIds: readonly string[]
}

export interface ModelCompareEnded {
  readonly jobId: string
  readonly status: 'completed' | 'failed' | 'cancelled'
  readonly verdict: string | null
}

export const modelCompareContract = defineContract('modelCompare', '分叉对比几个模型(扩展 model-compare 的):start 在一个会话的一处分叉点(缺省是当前对话最后一条消息),每个模型开一条分支、同一句话各跑一轮(Job 的 fanout 节点,并行),全部答完再请缺省模型对照各家回答写一段对比(call 节点)。分叉点那条分支不动、当前对话也不变,每家的回答留在自己那条分支里;要接着哪家的聊,用 session.restore 换成它。进度、暂停、取消都走 job 契约。会话账本里另记三条(界面从账本折出对比卡,不用另查):起的时候 ext/model-compare/started { jobId, fromMessageId, models },开出分支时 ext/model-compare/forked { jobId, branchIds }(与 models 同序),Job 收场时 ext/model-compare/ended { jobId, status, verdict }(status 是 completed / failed / cancelled,verdict 是对比那一段,没写出来为 null)。', {
  commands: {
    start: {
      description: '起一个对比 Job:分叉点缺省是 sessionId 的当前对话最后一条消息(当前对话没有消息就拒);给 fromMessageId 就是那条消息(它所在的分支是新分支的父分支;不在这个会话里或已删就拒),写 null 是从会话开头(界面上「换几个模型答这一句」就是从那句话之前那条开)。prompt 原样发进每条分支(里面的 {{…}} 不展开),models 至少两个、每个都要是登记过的模型(同一个模型写两遍也行,看同一模型两次的差别)。每条分支的标题是「服务商/模型」,分支里那条用户消息的来源是 job:<Job id>。答 Job 的 id;之后用 get 看各家回答与对比',
      input: z.object({ sessionId: z.string().min(1), prompt: z.string().min(1), models: z.array(modelRefSchema).min(MODEL_COMPARE_MIN_MODELS), fromMessageId: z.string().min(1).nullable().optional() }),
      output: z.object({ jobId: z.string() }),
    },
  },
  queries: {
    get: {
      description: '一个对比 Job 的状态(与 job 契约同一套)、各家回答 answers(按 start 时 models 的顺序,每条带服务商、模型与回答文字;分支没全部答完时为空表)与对比 verdict(缺省模型写的那一段,还没写完为 null)',
      input: z.object({ jobId: z.string().min(1) }),
      output: z.object({ status: jobStatusSchema, answers: z.array(modelCompareAnswerSchema), verdict: z.string().nullable() }),
    },
  },
  signals: {},
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
    SESSION_EMPTY: '会话的当前对话还没有消息,没处分叉;先聊一句再对比',
    MESSAGE_NOT_FOUND: '分叉点 fromMessageId 不在这个会话里,或它已删除',
    MODEL_NOT_FOUND: '有一个模型没登记(服务商或模型 id 不对)',
    JOB_NOT_FOUND: '没有这个 Job',
    NOT_MODEL_COMPARE_JOB: '这个 Job 不是对比模型的流程起的',
  },
})

export type ModelCompareContract = typeof modelCompareContract
