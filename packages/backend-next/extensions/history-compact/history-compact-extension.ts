import { z } from 'zod'
import type { ModelMessage, RequestBefore } from '@onething/contract/stages'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'

export interface HistoryCompactSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly threshold: number
}

export const historyCompactSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  threshold: z.number().min(0.5).max(0.9).default(0.8),
})

export const KEEP_LAST_TURNS = 4
export const SUMMARY_MAX_TOKENS = 8_192
export const REQUEST_OVERHEAD_TOKENS = 1_024
export const SUMMARY_SYSTEM = '你把一段对话压成摘要,给之后继续这段对话的模型看。分四节写:用户的目标与约束;已经做过的事与结论;碰过的文件、路径、关键数字与代码片段;还没做完的事。有「此前摘要」就把它合并进来,不要丢。去掉客套与重复,用对话本身的语言,直接写正文。'

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
  return Math.ceil(cjk / 1.8 + (text.length - cjk) / 4)
}

export function messageText(message: ModelMessage): string {
  return message.content.map((part) => {
    if (part.kind === 'text') return part.text
    if (part.kind === 'tool_use') return `[调用 ${part.name} ${JSON.stringify(part.input ?? {})}]`
    if (part.kind === 'tool_result') return `[${part.isError ? '工具出错' : '工具结果'} ${part.toolUseId}]\n${part.content}`
    if (part.kind === 'reasoning') return ''
    if (part.kind === 'document' || (part.kind === 'image' && 'data' in part)) return `[附件 ${part.name}]`
    return JSON.stringify(part)
  }).filter((s) => s.length > 0).join('\n')
}

export function estimateMessages(messages: readonly ModelMessage[]): number {
  return messages.reduce((n, message) => n + estimateTokens(messageText(message)) + 4, 0)
}

export const isSummary = (message: ModelMessage): boolean => message.role === 'user' && message.id.startsWith('compacted@')

export interface Turn {
  readonly messages: readonly ModelMessage[]
  readonly throughMessageId: string
}

export function splitTurns(messages: readonly ModelMessage[]): { readonly lead: readonly ModelMessage[]; readonly turns: readonly Turn[] } {
  const lead: ModelMessage[] = []
  const turns: Array<{ messages: ModelMessage[]; throughMessageId: string }> = []
  let pendingSystem: ModelMessage[] = []
  for (const message of messages) {
    if (message.role === 'system') { pendingSystem.push(message); continue }
    if (isSummary(message)) { lead.push(message); continue }
    if (message.role === 'user') {
      turns.push({ messages: [...pendingSystem, message], throughMessageId: message.id })
      pendingSystem = []
      continue
    }
    const current = turns[turns.length - 1]
    if (current === undefined) { lead.push(...pendingSystem, message); pendingSystem = []; continue }
    current.messages.push(...pendingSystem, message)
    current.throughMessageId = message.id
    pendingSystem = []
  }
  if (turns.length > 0) turns[turns.length - 1].messages.push(...pendingSystem)
  return { lead, turns }
}

export function renderTranscript(messages: readonly ModelMessage[]): string {
  return messages.map((message) => {
    if (isSummary(message)) return `此前摘要:\n${messageText(message).replace(/^\[此前对话的摘要\]\n/, '')}`
    const who = message.role === 'system' ? '环境' : message.role === 'user' ? '用户' : '助手'
    return `${who}:\n${messageText(message)}`
  }).join('\n\n')
}

export function clampMaxTokens(input: { readonly contextWindow: number; readonly maxOutputTokens: number; readonly inputTokens: number }): number | null {
  const remaining = input.contextWindow - input.inputTokens - REQUEST_OVERHEAD_TOKENS
  if (remaining <= 0) return null
  return Math.min(input.maxOutputTokens, remaining)
}

interface LastRequest {
  messagesEstimate: number
  fixedEstimate: number
  realInputTokens: number | null
}

class Gauge {
  private readonly last = new Map<string, LastRequest>()

  before(sessionId: string, request: RequestBefore): void {
    this.last.set(sessionId, { messagesEstimate: estimateMessages(request.messages), fixedEstimate: estimateTokens(request.system) + estimateTokens(JSON.stringify(request.tools)), realInputTokens: null })
  }

  after(sessionId: string, inputTokens: number): void {
    const last = this.last.get(sessionId)
    if (last !== undefined && inputTokens > 0) last.realInputTokens = inputTokens
  }

  project(sessionId: string, messages: readonly ModelMessage[], fallbackFixed: number): number {
    const last = this.last.get(sessionId)
    const fixed = last?.fixedEstimate ?? fallbackFixed
    const estimate = estimateMessages(messages) + fixed
    if (last === undefined || last.realInputTokens === null) return estimate
    const ratio = last.realInputTokens / Math.max(1, last.messagesEstimate + last.fixedEstimate)
    return Math.ceil(estimate * ratio)
  }
}

async function compact(api: ExtensionApi, gauge: Gauge, sessionId: string, messages: readonly ModelMessage[], signal: AbortSignal): Promise<{ throughMessageId: string; summary: string } | undefined> {
  const settings = api.settings.get<HistoryCompactSettings>()
  if (!settings.enabled) return undefined
  const environment = await api.sessions.environment(sessionId)
  const info = api.models.info(environment.providerId, environment.modelId)
  if (info === null) return undefined
  const line = info.contextWindow * settings.threshold
  const fallbackFixed = estimateTokens(environment.promptSystem.map((s) => s.text).join('\n\n'))
  if (gauge.project(sessionId, messages, fallbackFixed) < line) return undefined
  const { lead, turns } = splitTurns(messages)
  const cut = turns.length - KEEP_LAST_TURNS
  if (cut < 1) throw new Error(`压缩失败:最近 ${turns.length} 轮本身就超出模型窗口的 ${Math.round(settings.threshold * 100)}%,压不下去,请新开会话`)
  const compacted = [...lead, ...turns.slice(0, cut).flatMap((t) => t.messages)]
  const kept = turns.slice(cut).flatMap((t) => t.messages)
  let summary: string
  try {
    const completion = await api.models.complete({
      sessionId,
      purpose: 'history-compact',
      system: SUMMARY_SYSTEM,
      messages: [{ id: 'history-compact', role: 'user', content: [{ kind: 'text', text: renderTranscript(compacted) }] }],
      params: { maxTokens: Math.min(SUMMARY_MAX_TOKENS, info.maxOutputTokens) },
      signal,
    })
    summary = completion.text.trim()
  } catch (err) {
    if (signal.aborted) throw err
    throw new Error(`压缩失败:摘要请求没有成功(${err instanceof Error ? err.message : String(err)})`)
  }
  if (summary.length === 0) throw new Error('压缩失败:摘要请求回了空内容')
  const summaryMessage: ModelMessage = { id: 'compacted@next', role: 'user', content: [{ kind: 'text', text: `[此前对话的摘要]\n${summary}` }] }
  if (gauge.project(sessionId, [summaryMessage, ...kept], fallbackFixed) >= line) throw new Error(`压缩失败:压缩后最近 ${KEEP_LAST_TURNS} 轮加摘要仍超出模型窗口的 ${Math.round(settings.threshold * 100)}%,请新开会话`)
  return { throughMessageId: turns[cut - 1].throughMessageId, summary }
}

export const historyCompactExtension = defineExtension({
  manifest: {
    id: 'history-compact',
    name: '上下文压缩',
    version: '0.0.0',
    description: '两件事。① 压缩闸(view 变换,同步):用上一次请求服务商报回的真实输入 token 校准估算,预计这次要发的历史越过设置的阈值(缺省窗口的 80%)就压:原样保留最近 4 轮,之前的(含上一份摘要、工具调用与结果、环境块)交会话自己的模型写成四节摘要,落点交回核心;摘要请求没有固定超时只认中止;请求失败、回空、压完仍超线,这一轮就失败,不带着没压的历史继续发。② 夹 maxTokens(request.before 变换):没人给时按 min(模型输出上限, 窗口 − 估算输入 − 开销) 填。',
    settings: { version: 1, schema: historyCompactSettingsSchema },
  },
  activate(api) {
    const gauge = new Gauge()
    api.stages.observe('request.before', (request, ctx) => { gauge.before(ctx.sessionId, request) })
    api.stages.observe('request.after', (request, ctx) => { if (request.purpose === 'turn' && request.error === null) gauge.after(ctx.sessionId, request.usage.inputTokens) })
    api.stages.transform('view', async (view, ctx) => {
      const result = await compact(api, gauge, ctx.sessionId, view.messages, ctx.signal)
      return result === undefined ? undefined : { compact: result }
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
