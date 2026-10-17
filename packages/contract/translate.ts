import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const translationSchema = z.object({
  messageId: z.string(),
  runId: z.string(),
  target: z.string(),
  text: z.string(),
})

export type Translation = z.infer<typeof translationSchema>

export const translateContract = defineContract('translate', '自动翻译:每轮完整结束后把助手的回答译成目标语言,结果记在会话账本里(ext/translate/result),原文不动。', {
  commands: {},
  queries: {
    get: {
      description: '一个会话里已有的译文,按助手消息 id 对上',
      input: z.object({ sessionId: z.string().min(1) }),
      output: z.object({ items: z.array(translationSchema) }),
    },
  },
  signals: {
    'translate.changed': { description: '又出了一条译文', payload: z.object({ sessionId: z.string(), messageId: z.string() }), recover: 'get' },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
  },
})

export type TranslateContract = typeof translateContract
