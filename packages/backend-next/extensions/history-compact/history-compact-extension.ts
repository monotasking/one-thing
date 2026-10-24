import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { HISTORY_COMPACT_MANUAL_REASON, historyCompactContract } from '@onething/contract/history-compact'
import { branchTimeline } from '@onething/contract/session-branch'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { Gauge, estimateMessages, estimateTokens } from './history-compact-gauge.js'
import { compactByIndex, compactByIndexNow } from './history-compact-index.js'
import { HISTORY_COMPACT_SETTINGS_VERSION, historyCompactSettingsSchema, indexLines, migrateHistoryCompactSettings, type CompactStrategy, type HistoryCompactSettings, type IndexLines } from './history-compact-settings.js'
import { compactBySummary, compactBySummaryNow } from './history-compact-summary.js'
import { KEEP_LAST_TURNS, landableOf, splitTurns, type Compaction } from './history-compact-turns.js'

export const REQUEST_OVERHEAD_TOKENS = 1_024

export function clampMaxTokens(input: { readonly contextWindow: number; readonly maxOutputTokens: number; readonly inputTokens: number }): number | null {
  const remaining = input.contextWindow - input.inputTokens - REQUEST_OVERHEAD_TOKENS
  if (remaining <= 0) return null
  return Math.min(input.maxOutputTokens, remaining)
}

interface Sizing {
  readonly strategy: CompactStrategy
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly threshold: number
  readonly lines: IndexLines
  readonly fallbackFixed: number
}

export const historyCompactExtension = defineExtension({
  manifest: {
    id: 'history-compact',
    name: '上下文压缩',
    version: '0.0.0',
    description: '三件事。① 压缩闸(view 变换,同步):用上一次请求服务商报回的真实输入 token 校准估算,预计这次要发的历史越过设置的阈值(缺省窗口的 80%)就压:原样保留最近 4 轮,之前的(含上一份摘要、工具调用与结果、环境块)交会话自己的模型写成四节摘要,落点交回核心;摘要请求没有固定超时只认中止;请求失败、回空、压完仍超线,这一轮就失败,不带着没压的历史继续发。压法按会话种类在设置 strategy 里配,缺省 chat / coding 用上面的摘要、project 用目录:目录不请模型,越线时从最旧的轮滚出,一次滚到低线 target(缺省窗口的 50%,不低于高线时取 max(0.3, 高线 − 0.2))以下、至少留最近 4 轮(留 4 轮仍在低线之上但低于高线也照发),目录每次都由程序从折账重算(只取这一轮所在分支上的消息,别的分支里的轮不进目录)、不另落账:落点之前(含)的每一轮一行(时间、用户与助手各自第一行、工具次数,行末 #<那一轮用户消息的 id>),最多 50 行、更早的只记一句数,所以再压时旧行原样保留、新行追加;这条分支上有过模型写的摘要时(只认落点在这条分支上的,别的分支压的不算),落点最靠后那份摘掉的轮写成一行「此前 N 轮的摘要」、计进总数,之后的轮照常一轮一行;剩 4 轮仍不低于高线,这一轮就失败。两种压法的落点都只落在这条分支上真有的消息上:别的会话推来的通知、环境块跟着它后面那一轮走,不做落点。② 手动压一次(契约 historyCompact.compact):不看阈值,这个会话本来用哪种压法就用哪种,把这条分支最近 4 轮之前的全部压掉(目录一次滚到只剩 4 轮);经核心的 api.sessions.history 取这条分支下一轮的模型历史、api.sessions.compact 落账(session/compacted 带 reason manual,带上取历史时的 seq,核心据此分辨「会话刚有新动静」与程序错);会话有轮在跑、只有 4 轮或更少、压缩失败、压到一半会话有了新动静(COMPACT_STALE,核心原样答出)各答具名错误,失败什么都不记;同一会话的手动压缩排队一个一个做;扩展停用时还在飞的摘要请求中止。③ 夹 maxTokens(request.before 变换):没人给时按 min(模型输出上限, 窗口 − 估算输入 − 开销) 填。',
    settings: { version: HISTORY_COMPACT_SETTINGS_VERSION, schema: historyCompactSettingsSchema, migrate: migrateHistoryCompactSettings },
  },
  activate(api) {
    const gauge = new Gauge()
    const disposed = new AbortController()
    api.onDispose(() => { disposed.abort() })
    const lanes = new Map<string, Promise<unknown>>()
    const warnIfCrossed = (): void => {
      const settings = api.settings.get<HistoryCompactSettings>()
      const lines = indexLines(settings)
      if (lines.crossed) api.log.warn('target is not below threshold, index compaction lowers it', { threshold: settings.threshold, target: settings.target, using: lines.target })
    }
    const sizingOf = async (sessionId: string, where: { readonly sessionId: string } | { readonly spaceId: string }): Promise<Sizing | null> => {
      const settings = api.settings.get<HistoryCompactSettings>()
      const environment = await api.sessions.environment(sessionId)
      const info = api.models.info(environment.providerId, environment.modelId, where)
      if (info === null) return null
      return {
        strategy: settings.strategy[environment.kind], contextWindow: info.contextWindow, maxOutputTokens: info.maxOutputTokens, threshold: settings.threshold, lines: indexLines(settings),
        fallbackFixed: estimateTokens(environment.promptSystem.map((s) => s.text).join('\n\n')),
      }
    }
    const compactNow = async (sessionId: string, branchId: string): Promise<Compaction & { readonly strategy: CompactStrategy }> => {
      if ((await api.sessions.get(sessionId)).meta.deleted) throw new ContractError('SESSION_NOT_FOUND', `会话 ${sessionId} 已删除`)
      if ((await api.sessions.status(sessionId)).running) throw new ContractError('SESSION_RUNNING', `会话 ${sessionId} 有轮在跑,不能手动压缩;等它收场或先中止`)
      const { messages, seq } = await api.sessions.history(sessionId, branchId)
      const { turns } = splitTurns(messages, landableOf(branchTimeline(await api.sessions.get(sessionId), branchId)))
      if (turns.length <= KEEP_LAST_TURNS) throw new ContractError('NOTHING_TO_COMPACT', `分支 ${branchId} 上只有 ${turns.length} 轮(压过的从上次落点之后数),最近 ${KEEP_LAST_TURNS} 轮原样保留,没有可压的`)
      const sizing = await sizingOf(sessionId, { sessionId })
      if (sizing === null) throw new ContractError('COMPACT_FAILED', '压缩失败:会话现在的模型不在模型目录里,不知道窗口多大')
      const target = { sessionId, branchId, messages, signal: disposed.signal, ...sizing }
      const compaction = await (sizing.strategy === 'index' ? compactByIndexNow(api, gauge, target) : compactBySummaryNow(api, gauge, target)).catch((err: unknown) => {
        throw err instanceof ContractError ? err : new ContractError('COMPACT_FAILED', err instanceof Error ? err.message : String(err))
      })
      await api.sessions.compact(sessionId, { branchId, ...compaction, reason: HISTORY_COMPACT_MANUAL_REASON, historySeq: seq })
      return { ...compaction, strategy: sizing.strategy }
    }
    const oneAtATime = <T>(sessionId: string, task: () => Promise<T>): Promise<T> => {
      const next = (lanes.get(sessionId) ?? Promise.resolve()).then(task)
      const settled = next.catch(() => undefined)
      lanes.set(sessionId, settled)
      void settled.then(() => { if (lanes.get(sessionId) === settled) lanes.delete(sessionId) })
      return next
    }
    warnIfCrossed()
    api.settings.onChange(warnIfCrossed)
    api.stages.observe('request.before', (request, ctx) => { gauge.before(ctx.sessionId, request) })
    api.stages.observe('request.after', (request, ctx) => { if (request.purpose === 'turn' && request.error === null) gauge.after(ctx.sessionId, request.usage.inputTokens) })
    api.stages.transform('view', async (view, ctx) => {
      if (!api.settings.get<HistoryCompactSettings>().enabled) return undefined
      const sizing = await sizingOf(ctx.sessionId, { spaceId: ctx.spaceId })
      if (sizing === null) return undefined
      const folded = await api.sessions.get(ctx.sessionId)
      const branchId = folded.messages.find((m) => m.role === 'assistant' && m.id === view.runId)?.branchId ?? ROOT_BRANCH_ID
      const target = { sessionId: ctx.sessionId, branchId, messages: view.messages, signal: ctx.signal, ...sizing }
      const result = sizing.strategy === 'index' ? await compactByIndex(api, gauge, target) : await compactBySummary(api, gauge, target)
      return result === undefined ? undefined : { compact: result }
    })
    api.stages.transform('request.before', (request, ctx) => {
      if (request.params.maxTokens !== undefined) return undefined
      const info = api.models.info(request.providerId, request.modelId, { spaceId: ctx.spaceId })
      if (info === null) return undefined
      const inputTokens = estimateTokens(request.system) + estimateMessages(request.messages) + estimateTokens(JSON.stringify(request.tools))
      const maxTokens = clampMaxTokens({ contextWindow: info.contextWindow, maxOutputTokens: info.maxOutputTokens, inputTokens })
      return maxTokens === null ? undefined : { params: { ...request.params, maxTokens } }
    })
    const routes = new Hono()
    routes.post('/api/historyCompact/compact', zValidator('json', historyCompactContract.commands.compact.input, invalidInput), async (c) => {
      const { sessionId, branchId } = c.req.valid('json')
      return c.json(await oneAtATime(sessionId, () => compactNow(sessionId, branchId ?? ROOT_BRANCH_ID)))
    })
    api.http.mount(routes, [historyCompactContract])
  },
})
