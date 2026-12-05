import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import type { JobState } from '@onething/contract/job-fold'
import { MODEL_COMPARE_RECORD, modelCompareAnswerSchema, modelCompareContract, type ModelCompareEnded, type ModelCompareForked, type ModelCompareStarted } from '@onething/contract/model-compare'
import { messagesOnBranch } from '@onething/contract/session-branch'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension, invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import { MODEL_COMPARE_JUDGE_TEXT, MODEL_COMPARE_WORKFLOW_ID, modelCompareWorkflow, type ModelCompareInput, type ModelRef } from './model-compare-workflow.js'

const MODEL_COMPARE_STARTER = 'ext:model-compare'

const TITLE_PROMPT_LENGTH = 20

const answersSchema = z.array(modelCompareAnswerSchema)

function answersOf(output: unknown): z.infer<typeof answersSchema> {
  const parsed = answersSchema.safeParse(output)
  return parsed.success ? parsed.data : []
}

function titleOf(prompt: string, models: readonly ModelRef[]): string {
  return `对比 ${models.map((model) => model.modelId).join(' / ')}:${prompt.slice(0, TITLE_PROMPT_LENGTH)}`
}

function isCompareJob(job: JobState): boolean {
  return job.by === MODEL_COMPARE_STARTER && job.workflowId === MODEL_COMPARE_WORKFLOW_ID
}

function sessionOf(job: JobState): string | null {
  const node = job.workflow?.nodes.compare
  return node?.kind === 'fanout' ? node.session.id : null
}

function observeCompareJobs(api: ExtensionApi): void {
  api.jobs.observe(async ({ jobId, record }) => {
    const forked = record.type === 'job/node-started' && record.data.kind === 'fanout' && record.data.branchIds !== undefined
    if (!forked && record.type !== 'job/ended') return
    const job = await api.jobs.get(jobId)
    const sessionId = sessionOf(job)
    if (!isCompareJob(job) || sessionId === null) return
    if (record.type === 'job/node-started') {
      const data: ModelCompareForked = { jobId, branchIds: record.data.branchIds ?? [] }
      await api.ledger.append(sessionId, { type: MODEL_COMPARE_RECORD.forked, data })
      return
    }
    if (record.type !== 'job/ended') return
    const data: ModelCompareEnded = { jobId, status: record.data.outcome, verdict: typeof job.outputs.judge === 'string' ? job.outputs.judge : null }
    await api.ledger.append(sessionId, { type: MODEL_COMPARE_RECORD.ended, data })
  })
}

export const modelCompareExtension = defineExtension({
  manifest: {
    id: 'model-compare',
    name: '分叉对比模型',
    version: '0.0.0',
    texts: [MODEL_COMPARE_JUDGE_TEXT],
    description: '试车题 T10,分支原语:modelCompare.start 按 model-compare-workflow.ts 拼一张两节点的图起一个 Job —— compare(fanout:在分叉点 —— 缺省是会话根分支最后一条消息,给了 fromMessageId 就是那条(null 是从会话开头)—— 每个模型开一条分支,标题「服务商/模型」,消息是 {{input.prompt}},所以 prompt 里的 {{…}} 不展开;各分支并行各跑一轮,模型由 override 指定)→ judge(call:把 compare 的输出按 JSON 排进 prompt,请缺省模型写一段对比)。Job 落在会话所在的空间(judge 那次辅助请求用那个空间的服务商与钥匙)。起之前查会话在、没给分叉点时根分支有消息(SESSION_EMPTY)、给了的分叉点在且没删(MESSAGE_NOT_FOUND)、每个模型登记过(MODEL_NOT_FOUND)。modelCompare.get 从 Job 的节点输出读回各家回答与对比,不是本扩展起的 Job 答 NOT_MODEL_COMPARE_JOB。分叉点那条分支一条不动。会话账本里记三条:起 Job 之后 ext/model-compare/started(分叉点、模型),观察到 fanout 节点开出分支时 ext/model-compare/forked(分支 id,与模型同序),观察到 Job 收场时 ext/model-compare/ended(结局与对比那一段);只认本扩展起的对比 Job。',
  },
  activate(api) {
    observeCompareJobs(api)
    const routes = new Hono()
    routes.post('/api/modelCompare/start', zValidator('json', modelCompareContract.commands.start.input, invalidInput), async (c) => {
      const { sessionId, prompt, models, fromMessageId } = c.req.valid('json')
      const folded = await api.sessions.get(sessionId)
      if (fromMessageId === undefined && !folded.messages.some((message) => message.branchId === ROOT_BRANCH_ID && !message.deleted)) throw new ContractError('SESSION_EMPTY', `会话 ${sessionId} 的根分支还没有消息,没处分叉`)
      if (typeof fromMessageId === 'string' && !folded.messages.some((message) => message.id === fromMessageId && !message.deleted)) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${sessionId} 里没有消息 ${fromMessageId},或它已删除`)
      const missing = models.filter((model) => api.models.info(model.providerId, model.modelId, { sessionId }) === null)
      if (missing.length > 0) throw new ContractError('MODEL_NOT_FOUND', `这些模型没登记:${missing.map((model) => `${model.providerId}/${model.modelId}`).join('、')}`, { models: missing })
      const input: ModelCompareInput = { prompt }
      const job = await api.jobs.start(modelCompareWorkflow(api.texts.get(MODEL_COMPARE_JUDGE_TEXT), sessionId, models, fromMessageId), input, { title: titleOf(prompt, models), spaceId: api.sessions.spaceOf(sessionId) })
      const started: ModelCompareStarted = { jobId: job.id, fromMessageId: fromMessageId === undefined ? messagesOnBranch(folded, ROOT_BRANCH_ID).filter((message) => !message.deleted).at(-1)?.id ?? null : fromMessageId, models }
      await api.ledger.append(sessionId, { type: MODEL_COMPARE_RECORD.started, data: started })
      return c.json({ jobId: job.id })
    })
    routes.post('/api/modelCompare/get', zValidator('json', modelCompareContract.queries.get.input, invalidInput), async (c) => {
      const job = await api.jobs.get(c.req.valid('json').jobId)
      if (job.by !== MODEL_COMPARE_STARTER || job.workflowId !== MODEL_COMPARE_WORKFLOW_ID) throw new ContractError('NOT_MODEL_COMPARE_JOB', `Job ${job.id} 不是对比模型的流程起的`)
      return c.json({ status: job.status, answers: answersOf(job.outputs.compare), verdict: typeof job.outputs.judge === 'string' ? job.outputs.judge : null })
    })
    api.http.mount(routes, [modelCompareContract])
  },
})
