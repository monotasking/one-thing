import { z } from 'zod'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension } from '@onething/backend-next/extension'

export interface AutoTitleSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly maxChars: number
}

export const autoTitleSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  maxChars: z.number().int().min(4).max(80).default(24),
})

export function cleanTitle(raw: string, maxChars: number): string {
  const firstLine = raw.trim().split('\n')[0] ?? ''
  const unquoted = firstLine.replace(/^[「『"“'‘《(（]+/, '').replace(/[」』"”'’》)）。.!！?？,，、;；:：]+$/, '').trim()
  return [...unquoted].slice(0, maxChars).join('')
}

export const autoTitleExtension = defineExtension({
  manifest: {
    id: 'auto-title',
    name: '自动标题',
    version: '0.0.0',
    description: '一条分支上的第一轮完整结束后(只数这一轮所在分支上的消息,别的分支里的轮不算),拿那条分支上第一句用户的话与这一轮助手的回答请辅助模型起一个短标题,经 api.sessions.rename 写成 session/renamed(by ext:auto-title);已有标题、后续轮次、设置关掉都不动。',
    settings: { version: 1, schema: autoTitleSettingsSchema },
  },
  activate(api) {
    api.stages.observe('settle', async (settle, ctx) => {
      if (settle.outcome !== 'completed' || typeof settle.lastAssistantText !== 'string') return
      const settings = api.settings.get<AutoTitleSettings>()
      if (!settings.enabled) return
      const folded = await api.sessions.get(ctx.sessionId)
      if (folded.meta.title !== null) return
      const branchId = folded.messages.find((m) => m.role === 'assistant' && m.id === ctx.runId)?.branchId ?? ROOT_BRANCH_ID
      const messages = await api.sessions.messagesOnBranch(ctx.sessionId, branchId)
      const assistants = messages.filter((m) => m.role === 'assistant')
      const firstUser = messages.find((m) => m.role === 'user')
      if (assistants.length !== 1 || firstUser === undefined || firstUser.role !== 'user' || typeof firstUser.content !== 'string') return
      const completion = await api.models.complete({
        sessionId: ctx.sessionId,
        purpose: 'title',
        system: `你给一段对话起标题。只答标题本身,不加引号、标点或解释,不超过 ${settings.maxChars} 个字,用对话本身的语言。`,
        messages: [{ id: 'auto-title', role: 'user', content: [{ kind: 'text', text: `用户:${firstUser.content}\n助手:${settle.lastAssistantText}` }] }],
      })
      const title = cleanTitle(completion.text, settings.maxChars)
      if (title.length === 0) return
      await api.sessions.rename(ctx.sessionId, title)
    })
  },
})
