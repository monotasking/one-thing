import { z } from 'zod'
import type { ModelMessage } from '@onething/contract/stages'
import { defineExtension } from '@onething/backend-next/extension'

export interface HistoryCompactSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly threshold: number
  readonly keepLast: number
  readonly summaryMaxTokens: number
}

export const historyCompactSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  threshold: z.number().min(0.3).max(0.95).default(0.8),
  keepLast: z.number().int().min(2).max(50).default(4),
  summaryMaxTokens: z.number().int().min(128).max(8192).default(1024),
})

export const REQUEST_OVERHEAD_TOKENS = 1024

export const SUMMARY_SYSTEM = '你把一段对话压成摘要,给之后继续这段对话的模型看。保留:用户的目标与约束、已经做过的事与结论、还没做完的事、重要的文件名、路径、数字与代码片段。去掉客套与重复。用对话本身的语言,直接写摘要正文。'

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
  return Math.ceil(cjk / 1.8 + (text.length - cjk) / 4)
}

export function messageText(message: ModelMessage): string {
  return message.content.map((part) => (part.kind === 'text' ? part.text : JSON.stringify(part))).join('\n')
}

export function estimateMessages(messages: readonly ModelMessage[]): number {
  return messages.reduce((n, message) => n + estimateTokens(messageText(message)) + 4, 0)
}

export function foldedIdOf(message: ModelMessage): string | null {
  if (message.role === 'user') return message.id.startsWith('compacted@') ? null : message.id
  if (message.role === 'assistant') return message.id.split('#')[0] ?? null
  return null
}

export function clampMaxTokens(input: { readonly contextWindow: number; readonly maxOutputTokens: number; readonly inputTokens: number }): number | null {
  const remaining = input.contextWindow - input.inputTokens - REQUEST_OVERHEAD_TOKENS
  if (remaining <= 0) return null
  return Math.min(input.maxOutputTokens, remaining)
}

export const historyCompactExtension = defineExtension({
  manifest: {
    id: 'history-compact',
    name: '上下文压缩',
    version: '0.0.0',
    description: '两件事。① 压缩闸(view 变换):估算这次要发的历史占了模型窗口多少,越过设置的阈值就把最近 keepLast 条之前的对话交辅助模型压成摘要,落点交回核心写 session/compacted。② 夹 maxTokens(request.before 变换):没人给 maxTokens 时按 min(模型输出上限, 窗口 − 估算输入 − 开销) 填,塞不下就不填让服务商自己报错。估算器只认「中文 1.8 字一个 token、其余 4 字」,是估算不是真数。',
    settings: { version: 1, schema: historyCompactSettingsSchema },
  },
  activate(api) {
    api.stages.transform('view', async (view, ctx) => {
      const settings = api.settings.get<HistoryCompactSettings>()
      if (!settings.enabled) return undefined
      const environment = await api.sessions.environment(ctx.sessionId)
      const info = api.models.info(environment.providerId, environment.modelId)
      if (info === null) return undefined
      if (estimateMessages(view.messages) < info.contextWindow * settings.threshold) return undefined
      const eligible = view.messages.filter((m) => m.role !== 'system' && foldedIdOf(m) !== null)
      const cut = eligible.length - settings.keepLast
      if (cut < 1) return undefined
      const through = foldedIdOf(eligible[cut - 1])
      if (through === null) return undefined
      const transcript = eligible.slice(0, cut).map((m) => `${m.role}: ${messageText(m)}`).join('\n\n')
      const summary = await api.models.complete({
        sessionId: ctx.sessionId,
        purpose: 'history-compact',
        system: SUMMARY_SYSTEM,
        messages: [{ id: 'history-compact', role: 'user', content: [{ kind: 'text', text: transcript }] }],
        params: { maxTokens: settings.summaryMaxTokens },
        signal: ctx.signal,
      })
      if (summary.text.trim().length === 0) return undefined
      return { compact: { throughMessageId: through, summary: summary.text.trim() } }
    })
    api.stages.transform('request.before', (request) => {
      if (request.params.maxTokens !== undefined) return undefined
      const info = api.models.info(request.providerId, request.modelId)
      if (info === null) return undefined
      const inputTokens = estimateTokens(request.system) + estimateMessages(request.messages) + estimateTokens(JSON.stringify(request.tools))
      const maxTokens = clampMaxTokens({ contextWindow: info.contextWindow, maxOutputTokens: info.maxOutputTokens, inputTokens })
      return maxTokens === null ? undefined : { params: { ...request.params, maxTokens } }
    })
  },
})
