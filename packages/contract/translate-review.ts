import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { jobStatusSchema } from './job.js'

export const translateReviewContract = defineContract('translateReview', '固定流程「翻译 → 人确认 → 审校」(扩展 translate-review 的):start 按一张固定的三节点图起一个 Job —— translate(调一次模型把原文译成目标语言)→ confirm(等人经 job.confirm 确认,note 是给审校的备注)→ review(调一次模型拿原文、译文与备注审校,输出终稿);两次都是辅助调用,不开会话、不带工具。进度、暂停、取消都走 job 契约。', {
  commands: {
    start: {
      description: '起一个翻译审校 Job:text 是原文,target 是目标语言(缺省用设置 translate-review.target,出厂 English)。答 Job 的 id;之后用 get 看译文与终稿,用 job.confirm 放行审校;spaceId 是 Job 落在哪个空间(不给是 default),两次模型调用用那个空间的服务商与钥匙',
      input: z.object({ text: z.string().min(1), target: z.string().min(1).optional(), spaceId: z.string().min(1).optional() }),
      output: z.object({ jobId: z.string() }),
    },
  },
  queries: {
    get: {
      description: '一个翻译审校 Job 的状态(与 job 契约同一套:running / waiting / paused / interrupted / completed / failed / cancelled)、译文(translate 节点的输出,还没译完为 null)与终稿(review 节点的输出,还没审完为 null)',
      input: z.object({ jobId: z.string().min(1) }),
      output: z.object({ status: jobStatusSchema, translation: z.string().nullable(), final: z.string().nullable() }),
    },
  },
  signals: {},
  errors: {
    JOB_NOT_FOUND: '没有这个 Job',
    NOT_TRANSLATE_REVIEW_JOB: '这个 Job 不是翻译审校流程起的',
  },
})

export type TranslateReviewContract = typeof translateReviewContract
