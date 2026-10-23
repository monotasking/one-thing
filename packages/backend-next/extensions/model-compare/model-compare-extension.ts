import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import { modelCompareAnswerSchema, modelCompareContract } from '@onething/contract/model-compare'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { MODEL_COMPARE_WORKFLOW_ID, modelCompareWorkflow, type ModelCompareInput, type ModelRef } from './model-compare-workflow.js'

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

export const modelCompareExtension = defineExtension({
  manifest: {
    id: 'model-compare',
    name: '分叉对比模型',
    version: '0.0.0',
    description: '试车题 T10,分支原语:modelCompare.start 按 model-compare-workflow.ts 拼一张两节点的图起一个 Job —— compare(fanout:在会话根分支最后一条消息处每个模型开一条分支,标题「服务商/模型」,消息是 {{input.prompt}},所以 prompt 里的 {{…}} 不展开;各分支并行各跑一轮,模型由 override 指定)→ judge(call:把 compare 的输出按 JSON 排进 prompt,请缺省模型写一段对比)。Job 落在会话所在的空间(judge 那次辅助请求用那个空间的服务商与钥匙)。起之前查会话在、根分支有消息(SESSION_EMPTY)、每个模型登记过(MODEL_NOT_FOUND)。modelCompare.get 从 Job 的节点输出读回各家回答与对比,不是本扩展起的 Job 答 NOT_MODEL_COMPARE_JOB。根分支一条不动。',
  },
  activate(api) {
    const routes = new Hono()
    routes.post('/api/modelCompare/start', zValidator('json', modelCompareContract.commands.start.input, invalidInput), async (c) => {
      const { sessionId, prompt, models } = c.req.valid('json')
      const folded = await api.sessions.get(sessionId)
      if (!folded.messages.some((message) => message.branchId === ROOT_BRANCH_ID && !message.deleted)) throw new ContractError('SESSION_EMPTY', `会话 ${sessionId} 的根分支还没有消息,没处分叉`)
      const missing = models.filter((model) => api.models.info(model.providerId, model.modelId, { sessionId }) === null)
      if (missing.length > 0) throw new ContractError('MODEL_NOT_FOUND', `这些模型没登记:${missing.map((model) => `${model.providerId}/${model.modelId}`).join('、')}`, { models: missing })
      const input: ModelCompareInput = { prompt }
      const job = await api.jobs.start(modelCompareWorkflow(sessionId, models), input, { title: titleOf(prompt, models), spaceId: api.sessions.spaceOf(sessionId) })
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
