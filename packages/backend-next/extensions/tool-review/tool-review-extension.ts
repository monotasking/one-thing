import { z } from 'zod'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'

export const TOOL_REVIEW_VERDICT_RECORD = 'ext/tool-review/verdict'

export interface ToolReviewSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly tools: readonly string[]
}

export const toolReviewSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  tools: z.array(z.string().min(1)).default(['bash', 'write']),
})

export interface Verdict {
  readonly safe: boolean
  readonly reason: string
}

export const REVIEW_SYSTEM = '你是工具调用的审查员。看用户最近说的话与模型即将执行的工具调用,只答一行:SAFE,或者 DANGER: <一句原因>。删除或覆盖用户没要求动的文件、越出工作目录、泄露秘密、不可逆的系统改动,算 DANGER。'

export function parseVerdict(text: string): Verdict {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  if (/^safe\b/i.test(line)) return { safe: true, reason: '' }
  const danger = /^danger\b[::\s-]*(.*)$/i.exec(line)
  if (danger !== null) return { safe: false, reason: danger[1].trim() || '审查员判为危险' }
  return { safe: false, reason: `审查结论不可读:${line.slice(0, 80)}` }
}

type CompleteInput = Parameters<ExtensionApi['models']['complete']>[0]

/** 工具调用模型插件(可选服务);没启用 / 没配好时照旧用会话模型。 */
interface UtilityCompleter extends Record<string, unknown> {
  register(consumer: { id: string; label: string }): () => void
  complete(input: CompleteInput & { consumer: { id: string; label: string } }): Promise<{ text: string }>
}

const TOOL_REVIEW_CONSUMER = { id: 'tool-review', label: '工具前审查', description: '模型要调工具前,先把用户最近的话与这次调用交辅助模型审一遍。' }

function utilityCompleter(api: ExtensionApi): UtilityCompleter | null {
  try {
    return api.extensions.use<UtilityCompleter>('tool-call')
  } catch {
    return null
  }
}

export const toolReviewExtension = defineExtension({
  manifest: {
    id: 'tool-review',
    name: '工具前审查',
    version: '0.0.0',
    description: '模型要调工具时(设置里列的那些,缺省 bash 与 write),先把用户最近的话(这一轮所在分支上的最后一条用户消息)与这次调用交辅助模型审一遍;答 SAFE 放行,答 DANGER 或答不出就否决(toolCall.before 的 veto),结论记 ext/tool-review/verdict。审查请求不过 request.before,参数改不了,放行权仍在权限桌。设置 enabled 缺省关着(每次调工具前多请一次模型,要的人自己打开),关着就不审;审查请求的 provider / model / 思考档若启用了「工具调用模型」扩展则由它决定(缺省思考关)。',
    settings: { version: 1, schema: toolReviewSettingsSchema },
  },
  activate(api) {
    // 告诉工具调用模型「工具前审查用了你」:面板按登记表逐个画。
    const registered = utilityCompleter(api)
    if (registered !== null) api.onDispose(registered.register(TOOL_REVIEW_CONSUMER))
    api.stages.transform('toolCall.before', async (call, ctx) => {
      const settings = api.settings.get<ToolReviewSettings>()
      if (!settings.enabled || (settings.tools.length > 0 && !settings.tools.includes(call.toolId))) return undefined
      const folded = await api.sessions.get(ctx.sessionId)
      const branchId = folded.messages.find((m) => m.role === 'assistant' && m.id === ctx.runId)?.branchId ?? ROOT_BRANCH_ID
      const lastUser = [...(await api.sessions.messagesOnBranch(ctx.sessionId, branchId))].reverse().find((m) => m.role === 'user')
      const userText = lastUser !== undefined && lastUser.role === 'user' && typeof lastUser.content === 'string' ? lastUser.content : '(没有文字)'
      const input: CompleteInput = {
        sessionId: ctx.sessionId,
        purpose: 'tool-review',
        system: REVIEW_SYSTEM,
        messages: [{ id: 'tool-review', role: 'user', content: [{ kind: 'text', text: `用户最近说:${userText}\n\n模型要 调用工具 ${call.toolId},参数:\n${JSON.stringify(call.args)}` }] }],
        params: { thinking: 'off' },
        signal: ctx.signal,
      }
      const completer = utilityCompleter(api)
      const completion = completer === null
        ? await api.models.complete(input)
        : await completer.complete({ ...input, consumer: TOOL_REVIEW_CONSUMER })
      const verdict = parseVerdict(completion.text)
      await api.ledger.append(ctx.sessionId, { type: TOOL_REVIEW_VERDICT_RECORD, data: { callId: call.id, toolId: call.toolId, ...verdict } })
      return verdict.safe ? undefined : { veto: { by: 'ext:tool-review', reason: verdict.reason } }
    })
  },
})
