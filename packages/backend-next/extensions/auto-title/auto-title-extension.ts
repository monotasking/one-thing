import { z } from 'zod'
import type { ModelMessage } from '@onething/contract/stages'
import { defineExtension, type ExtensionTexts } from '@onething/extension-sdk'

export interface AutoTitleSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly maxChars: number
}

export const autoTitleSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  maxChars: z.number().int().min(4).max(80).default(24),
})

const TITLE_EXCERPT_LIMIT = 1_200

const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/

export function cleanTitle(raw: string, maxChars: number): string {
  const firstLine = raw.trim().split('\n')[0] ?? ''
  const unquoted = firstLine
    .replace(/^(?:title|标题)\s*[:：]\s*/i, '')
    .replace(/^[「『"“'‘《(（]+/, '')
    .replace(/[」』"”'’》)）。.!！?？,，、;；:：]+$/, '')
    .trim()
  if (unquoted.length === 0) return ''
  if (CJK.test(unquoted)) return [...unquoted].slice(0, maxChars).join('')
  const maxWords = Math.max(2, Math.floor(maxChars / 4))
  const words = unquoted.split(/\s+/).filter(Boolean)
  let clipped = words.slice(0, maxWords).join(' ')
  if (clipped.length > maxChars) {
    const cut = clipped.slice(0, maxChars)
    const lastSpace = cut.lastIndexOf(' ')
    clipped = (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()
  }
  return clipped
}

const INSTRUCTION_ECHO = /(只答|只输出|不要解释|不要复述|不加引号|不超过\s*\d+\s*个?字|标题本身|这些要求|output one short title|do not (copy|execute|repeat)|no quotes|at most \d+ (characters|words)|<user_message>|<\/user_message>)/i

export function titleExcerpt(raw: string): string {
  const text = raw
    .replace(/\{\{[^}]*\}\}/g, ' ')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= TITLE_EXCERPT_LIMIT) return text
  const head = text.slice(0, Math.floor(TITLE_EXCERPT_LIMIT * 0.7)).trim()
  const tail = text.slice(-Math.floor(TITLE_EXCERPT_LIMIT * 0.25)).trim()
  return `${head} … ${tail}`
}

export function fallbackTitle(source: string, maxChars: number): string {
  const firstLine = source.trim().split('\n')[0] ?? ''
  const cleaned = firstLine
    .replace(/\s+/g, ' ')
    .replace(/^[`"'“”‘’#:\-\s]+/, '')
    .replace(/[`"'“”‘’\s]+$/, '')
    .trim()
  return cleanTitle(cleaned, maxChars)
}

export function titleOrFallback(raw: string, maxChars: number, source: string): string {
  const title = cleanTitle(raw, maxChars)
  if (title.length === 0 || INSTRUCTION_ECHO.test(raw) || INSTRUCTION_ECHO.test(title)) {
    return fallbackTitle(source, maxChars)
  }
  return title
}

function titleSystem(texts: ExtensionTexts, maxChars: number): string {
  return texts.get('auto-title-system.md', { maxChars, maxWords: Math.max(2, Math.floor(maxChars / 4)) })
}

function titleMessage(userText: string): string {
  return `<user_message>\n${titleExcerpt(userText)}\n</user_message>`
}

const TOOL_CALL = 'tool-call'
const AUTO_TITLE_CONSUMER = { id: 'auto-title', label: '自动标题', description: '会话还没有标题时,第一条消息发出去就请模型起一个短标题。' }

export const autoTitleExtension = defineExtension({
  manifest: {
    id: 'auto-title',
    name: '自动标题',
    version: '0.0.0',
    texts: ['auto-title-system.md'],
    description: '会话还没有标题时,第一条消息发出去就请辅助模型异步起一个短标题(不等这一轮回答完成),经 api.sessions.rename 写成 session/renamed(by ext:auto-title);发送时那次没成(模型失败 / 一直不回来)的话,这一轮结束后拿那条分支上第一句用户的话再试一次,最多两次。标题请求只有 system 与一条 user:用户原话先裁成短材料(去引用 token、代码块折叠、超长取头尾),没有 assistant 消息。已有标题、后续轮次、设置关掉都不动;模型复读指令或给出空标题时退回用户第一句截断。若启用了「工具调用模型」扩展,标题请求的 provider / model / 思考档由它决定。',
    settings: { version: 1, schema: autoTitleSettingsSchema },
  },
  async activate(api) {
    if (await api.extensions.has(TOOL_CALL)) await api.extensions.call(TOOL_CALL, 'register', AUTO_TITLE_CONSUMER)
    const inFlight = new Map<string, Promise<void>>()
    const attempts = new Map<string, number>()

    async function requestTitle(sessionId: string, userText: string): Promise<void> {
      const { maxChars } = api.settings.get<AutoTitleSettings>()
      const messages: ModelMessage[] = [{ id: 'auto-title', role: 'user', content: [{ kind: 'text', text: titleMessage(userText) }] }]
      const input = {
        sessionId,
        purpose: 'title',
        system: titleSystem(api.texts, maxChars),
        messages,
        params: { temperature: 0.2, thinking: 'off' as const },
      }
      const signal = AbortSignal.timeout(15_000)
      const completion = await api.extensions.has(TOOL_CALL)
        ? await api.extensions.call<{ text: string }>(TOOL_CALL, 'complete', { ...input, consumer: AUTO_TITLE_CONSUMER }, { signal })
        : await api.models.complete({ ...input, signal })
      const title = titleOrFallback(completion.text, maxChars, titleExcerpt(userText))
      if (title.length === 0) return
      const folded = await api.sessions.get(sessionId)
      if (folded.meta.title !== null) return
      await api.sessions.rename(sessionId, title)
    }

    async function generate(sessionId: string, userText: string): Promise<void> {
      if (!api.settings.get<AutoTitleSettings>().enabled) return
      const used = attempts.get(sessionId) ?? 0
      if (used >= 2) return
      const before = await api.sessions.get(sessionId)
      if (before.meta.title !== null) return
      attempts.set(sessionId, used + 1)
      await requestTitle(sessionId, userText)
    }

    function start(sessionId: string, userText: string): Promise<void> {
      const pending = inFlight.get(sessionId)
      if (pending !== undefined) return pending
      const task = generate(sessionId, userText).finally(() => {
        if (inFlight.get(sessionId) === task) inFlight.delete(sessionId)
      })
      inFlight.set(sessionId, task)
      void task.catch(() => undefined)
      return task
    }

    api.stages.observe('turnSetup', (setup) => {
      if (!setup.isFirstInSession || typeof setup.userMessage.content !== 'string') return
      const text = setup.userMessage.content
      if (text.trim().length === 0) return
      void start(setup.sessionId, text).catch((error) => {
        api.log.warn('auto-title failed at send', { sessionId: setup.sessionId, err: error })
      })
    })

    api.stages.observe('settle', async (_settle, ctx) => {
      if (!api.settings.get<AutoTitleSettings>().enabled) return
      const pending = inFlight.get(ctx.sessionId)
      if (pending !== undefined) await pending.catch(() => undefined)
      const folded = await api.sessions.get(ctx.sessionId)
      if (folded.meta.title !== null) return
      const branchId = folded.messages.find((m) => m.role === 'assistant' && m.id === ctx.runId)?.branchId ?? folded.currentBranchId
      const messages = await api.sessions.messagesOnBranch(ctx.sessionId, branchId)
      const firstUser = messages.find((m) => m.role === 'user')
      if (firstUser === undefined || firstUser.role !== 'user' || typeof firstUser.content !== 'string') return
      try {
        await start(ctx.sessionId, firstUser.content)
      } catch (error) {
        api.log.warn('auto-title failed at settle', { sessionId: ctx.sessionId, err: error })
      }
    })
  },
})
