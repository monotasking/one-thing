import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { translateContract, type Translation } from '@onething/contract/translate'
import { defineExtension, invalidInput, type ExtensionApi } from '@onething/backend-next/extension'

export const TRANSLATE_RESULT_RECORD = 'ext/translate/result'

export interface TranslateSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly target: string
}

export const translateSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  target: z.string().min(1).default('en'),
})

export function translationsOf(records: readonly SealedSessionRecord[]): Translation[] {
  return records.filter((r) => r.type === TRANSLATE_RESULT_RECORD).map((r) => r.data as Translation)
}

async function readSession(api: ExtensionApi, sessionId: string): Promise<readonly SealedSessionRecord[]> {
  try {
    return await api.ledger.read(sessionId)
  } catch {
    throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${sessionId}`)
  }
}

export const translateExtension = defineExtension({
  manifest: {
    id: 'translate',
    name: '自动翻译',
    version: '0.0.0',
    description: '每轮完整结束后把助手的回答交辅助模型译成设置里的目标语言,记一条 ext/translate/result(messageId = 那条助手消息),发 translate.changed;查询 translate.get 读回。原文不动。设置 enabled 缺省关着(每轮多请一次模型,要的人自己打开),关着就不译。',
    settings: { version: 1, schema: translateSettingsSchema },
  },
  activate(api) {
    api.stages.observe('settle', async (settle, ctx) => {
      if (settle.outcome !== 'completed' || typeof settle.lastAssistantText !== 'string' || settle.lastAssistantText.trim().length === 0) return
      const settings = api.settings.get<TranslateSettings>()
      if (!settings.enabled) return
      const completion = await api.models.complete({
        sessionId: ctx.sessionId,
        purpose: 'translate',
        system: `Translate the user's text into ${settings.target}. Reply with the translation only, keeping formatting.`,
        messages: [{ id: 'translate', role: 'user', content: [{ kind: 'text', text: settle.lastAssistantText }] }],
      })
      const text = completion.text.trim()
      if (text.length === 0) return
      const data: Translation = { messageId: settle.runId, runId: settle.runId, target: settings.target, text }
      await api.ledger.append(ctx.sessionId, { type: TRANSLATE_RESULT_RECORD, data })
      api.signals.emit('translate.changed', { sessionId: ctx.sessionId, messageId: settle.runId })
    })
    const routes = new Hono()
    routes.post('/api/translate/get', zValidator('json', translateContract.queries.get.input, invalidInput), async (c) => c.json({ items: translationsOf(await readSession(api, c.req.valid('json').sessionId)) }))
    api.http.mount(routes, [translateContract])
  },
})
