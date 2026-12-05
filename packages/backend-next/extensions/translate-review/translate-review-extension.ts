import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { translateReviewContract } from '@onething/contract/translate-review'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { TRANSLATE_REVIEW_TEXTS, TRANSLATE_REVIEW_WORKFLOW_ID, translateReviewWorkflow, type TranslateReviewInput } from './translate-review-workflow.js'

const TRANSLATE_REVIEW_STARTER = 'ext:translate-review'

const TITLE_TEXT_LENGTH = 20

export interface TranslateReviewSettings extends Record<string, unknown> {
  readonly target: string
}

export const translateReviewSettingsSchema = z.object({ target: z.string().min(1).default('English') })

function textOutput(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function titleOf(input: TranslateReviewInput): string {
  return `翻译审校(${input.target}):${input.text.slice(0, TITLE_TEXT_LENGTH)}`
}

export const translateReviewExtension = defineExtension({
  manifest: {
    id: 'translate-review',
    name: '翻译审校',
    version: '0.0.0',
    texts: [TRANSLATE_REVIEW_TEXTS.translate, TRANSLATE_REVIEW_TEXTS.review],
    description: '试车题 T9,固定流程 = 多节点 Job:translateReview.start 按 translate-review-workflow.ts 里那张固定的图起一个 Job —— translate(call,把原文译成目标语言)→ confirm(wait confirm,人经 job.confirm 放行,note 交给审校)→ review(call,拿原文、译文与备注审校,输出终稿);两次都是辅助调用(purpose 由解释器记成 job:<id>/<节点>),不开会话、不带工具;Job 落在入参 spaceId 那个空间(不给是 default),两次调用用那个空间的服务商与钥匙。目标语言缺省读设置 translate-review.target(出厂 English)。translateReview.get 从 Job 的节点输出读回译文与终稿,不是本扩展起的 Job 答 NOT_TRANSLATE_REVIEW_JOB。',
    settings: { version: 1, schema: translateReviewSettingsSchema },
  },
  activate(api) {
    const routes = new Hono()
    routes.post('/api/translateReview/start', zValidator('json', translateReviewContract.commands.start.input, invalidInput), async (c) => {
      const { text, target, spaceId } = c.req.valid('json')
      const input: TranslateReviewInput = { text, target: target ?? api.settings.get<TranslateReviewSettings>().target }
      const job = await api.jobs.start(translateReviewWorkflow(api.texts), input, { title: titleOf(input), spaceId: spaceId ?? DEFAULT_SPACE_ID })
      return c.json({ jobId: job.id })
    })
    routes.post('/api/translateReview/get', zValidator('json', translateReviewContract.queries.get.input, invalidInput), async (c) => {
      const job = await api.jobs.get(c.req.valid('json').jobId)
      if (job.by !== TRANSLATE_REVIEW_STARTER || job.workflowId !== TRANSLATE_REVIEW_WORKFLOW_ID) throw new ContractError('NOT_TRANSLATE_REVIEW_JOB', `Job ${job.id} 不是翻译审校流程起的`)
      return c.json({ status: job.status, translation: textOutput(job.outputs.translate), final: textOutput(job.outputs.review) })
    })
    api.http.mount(routes, [translateReviewContract])
  },
})
