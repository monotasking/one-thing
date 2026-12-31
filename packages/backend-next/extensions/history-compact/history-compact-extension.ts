import { ContractError } from '@onething/contract/contract-define'
import { branchTimeline, messagesOutsideRuns } from '@onething/contract/session-branch'
import type { ModelMessage } from '@onething/contract/stages'
import { defineExtension, type AnswerFn } from '@onething/backend-next/extension'
import { compactByIndex } from './history-compact-index.js'
import { HISTORY_COMPACT_SETTINGS_VERSION, historyCompactSettingsSchema, indexLines, migrateHistoryCompactSettings, type HistoryCompactSettings } from './history-compact-settings.js'
import { compactBySummary } from './history-compact-summary.js'
import { KEEP_LAST_TURNS, splitTurns } from './history-compact-turns.js'

export const REQUEST_OVERHEAD_TOKENS = 1_024
export const DEFAULT_MAX_OUTPUT_TOKENS = 65_536

export function defaultMaxOutputTokens(input: { readonly contextWindow: number; readonly maxOutputTokens: number; readonly threshold?: number }): number {
  const threshold = input.threshold ?? 0.8
  const headroom = Math.floor(input.contextWindow * (1 - threshold) + 1e-6)
  return Math.max(1, Math.min(DEFAULT_MAX_OUTPUT_TOKENS, input.maxOutputTokens, headroom))
}

export function clampMaxTokens(input: { readonly contextWindow: number; readonly maxOutputTokens: number; readonly threshold?: number; readonly inputTokens: number; readonly requested?: number }): number | null {
  const remaining = input.contextWindow - input.inputTokens - REQUEST_OVERHEAD_TOKENS
  if (remaining <= 0) return null
  const wanted = input.requested === undefined
    ? defaultMaxOutputTokens(input)
    : Math.max(1, Math.min(input.requested, input.maxOutputTokens))
  return Math.min(wanted, remaining)
}

export const historyCompactExtension = defineExtension({
  manifest: {
    id: 'history-compact',
    name: '上下文压缩',
    version: '0.0.0',
    texts: ['history-compact-summary-system.md'],
    description: '两件事。① 压缩(登记 answer compact,自动与手动走同一条):历史快占满模型窗口时(线是设置里的 threshold,缺省 80%)由核心叫到;enabled 关着就从不自动压,手动照样能压。原样保留最近 4 轮,之前的压掉。压法按会话种类在设置 strategy 里配:summary(chat / coding 缺省)请正在用的模型写四节摘要,上一份摘要、工具调用与结果、环境块都写进转录;一次装不下模型窗口就分几段依次请,后一段接着前一段的摘要写,单独一条就超长的消息也切开;index(project 缺省)由程序写目录、不请模型,每轮一行、最多 50 行,自动压时从最旧的轮滚起、滚到 target(缺省 50%,不低于 threshold 时取 max(0.3, threshold − 0.2))以下为止,手动压时一次滚到只剩 4 轮。压完仍不低于 threshold、摘要请求失败或回空都算没压成:自动压时这一轮停下,手动压时只有这次点击失败。扩展停用时还在飞的摘要请求中止。② 限制单次输出长度(request.before):没人给 maxTokens 时预留 min(64K, 模型输出上限, 窗口 × (1 − threshold)),再按核心算好的 inputTokens 把窗口余量留够;给了就照给,同样按余量收小。',
    settings: { version: HISTORY_COMPACT_SETTINGS_VERSION, schema: historyCompactSettingsSchema, migrate: migrateHistoryCompactSettings },
  },
  activate(api) {
    const disposed = new AbortController()
    api.onDispose(() => { disposed.abort() })
    const compact: AnswerFn<'compact'> = async (asked, ctx) => {
      const settings = api.settings.get<HistoryCompactSettings>()
      const { identity: { kind } } = await api.sessions.task(ctx.sessionId)
      const timeline = branchTimeline(await api.sessions.get(ctx.sessionId), asked.branchId)
      const { turns } = splitTurns(asked.messages, messagesOutsideRuns(timeline))
      if (asked.trigger === 'manual' && turns.length <= KEEP_LAST_TURNS) throw new ContractError('NOTHING_TO_COMPACT', `分支 ${asked.branchId} 上只有 ${turns.length} 轮(压过的从上次落点之后数),最近 ${KEEP_LAST_TURNS} 轮原样保留,没有可压的`)
      const model = { providerId: asked.providerId, modelId: asked.modelId }
      const input = { ...asked, sessionId: ctx.sessionId, signal: AbortSignal.any([ctx.signal, disposed.signal]), project: (messages: readonly ModelMessage[]) => api.sessions.countTokens(ctx.sessionId, messages, model) }
      return settings.strategy[kind] === 'index' ? compactByIndex(api, { ...input, lines: indexLines(settings) }) : compactBySummary(api, { ...input, threshold: settings.threshold })
    }
    const signed: { off: () => void } = { off: () => undefined }
    const signUp = (): void => {
      const settings = api.settings.get<HistoryCompactSettings>()
      const lines = indexLines(settings)
      if (lines.crossed) api.log.warn('target is not below threshold, index compaction lowers it', { threshold: settings.threshold, target: settings.target, using: lines.target })
      const previous = signed.off
      signed.off = api.stages.answer('compact', { at: settings.enabled ? settings.threshold : null }, compact)
      previous()
    }
    signUp()
    api.settings.onChange(signUp)
    api.stages.transform('request.before', ({ providerId, modelId, inputTokens, params }, ctx) => {
      const info = api.models.info(providerId, modelId, { spaceId: ctx.spaceId })
      if (info === null) return undefined
      const { threshold } = api.settings.get<HistoryCompactSettings>()
      const maxTokens = clampMaxTokens({ contextWindow: info.contextWindow, maxOutputTokens: info.maxOutputTokens, threshold, inputTokens, requested: params.maxTokens })
      return maxTokens === null ? undefined : { params: { ...params, maxTokens } }
    })
  },
})
