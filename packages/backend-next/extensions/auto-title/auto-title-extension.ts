import { z } from 'zod'
import type { FoldedUserMessage } from '@onething/contract/session-fold'
import type { ModelMessage, TurnSetup } from '@onething/contract/stages'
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
const TITLE_WAIT_MS = 8_000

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

export function titleWithoutModel(text: string, attachmentNames: readonly string[], maxChars: number): string {
  const bare = text.replace(/\{\{[^}]*?([^}/:]*)\}\}/g, '$1').replace(/\s+/g, ' ').trim()
  const attached = attachmentNames[0] ?? ''
  return [fallbackTitle(titleExcerpt(text), maxChars), fallbackTitle(bare, maxChars), cleanTitle(attached, maxChars), clip(bare, maxChars), clip(attached, maxChars)].find((title) => title.length > 0) ?? ''
}

function clip(text: string, maxChars: number): string {
  return [...text].slice(0, maxChars).join('').trim()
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
    description: '说过话的会话一定有标题。会话还没有标题时,第一条消息发出去就请辅助模型异步起一个短标题(不等这一轮回答完成),经 api.sessions.rename 写成 session/renamed(by ext:auto-title)。模型失败、8 秒没答、复读指令、给出空标题,或者设置里关了自动起标题,都当场拿这条分支上第一句用户的话的开头当标题;那句话没有字时用第一个附件的文件名。已有标题的不动。启动时把说过话却没有标题的旧会话照同一条规则补上。标题请求只有 system 与一条 user:用户原话先裁成短材料(去引用 token、代码块折叠、超长取头尾),没有 assistant 消息。若启用了「工具调用模型」扩展,标题请求的 provider / model / 思考档由它决定。',
    settings: { version: 1, schema: autoTitleSettingsSchema },
  },
  async activate(api) {
    if (await api.extensions.has(TOOL_CALL)) await api.extensions.call(TOOL_CALL, 'register', AUTO_TITLE_CONSUMER)
    const inFlight = new Map<string, Promise<void>>()

    async function askModel(sessionId: string, userText: string, maxChars: number): Promise<string> {
      const messages: ModelMessage[] = [{ id: 'auto-title', role: 'user', content: [{ kind: 'text', text: titleMessage(userText) }] }]
      const input = {
        sessionId,
        purpose: 'title',
        system: titleSystem(api.texts, maxChars),
        messages,
        params: { temperature: 0.2, thinking: 'off' as const },
      }
      const signal = AbortSignal.timeout(TITLE_WAIT_MS)
      const answer = await api.extensions.has(TOOL_CALL)
        ? api.extensions.call<{ text: string }>(TOOL_CALL, 'complete', { ...input, consumer: AUTO_TITLE_CONSUMER }, { signal })
        : api.models.complete({ ...input, signal })
      const completion = await Promise.race([answer, rejectOnAbort(signal)])
      return titleOrFallback(completion.text, maxChars, titleExcerpt(userText))
    }

    async function modelTitle(sessionId: string, userText: string, maxChars: number): Promise<string> {
      if (!api.settings.get<AutoTitleSettings>().enabled || titleExcerpt(userText).length === 0) return ''
      try {
        return await askModel(sessionId, userText, maxChars)
      } catch (error) {
        api.log.warn('auto-title model failed', { sessionId, err: error })
        return ''
      }
    }

    async function name(sessionId: string, branchId: string | undefined, ask: typeof modelTitle): Promise<void> {
      if ((await api.sessions.get(sessionId)).meta.title !== null) return
      const first = (await api.sessions.messagesOnBranch(sessionId, branchId)).find((message): message is FoldedUserMessage => message.role === 'user')
      if (first === undefined) return
      const { maxChars } = api.settings.get<AutoTitleSettings>()
      const text = await api.sessions.textOf(sessionId, first.content)
      const title = (await ask(sessionId, text, maxChars)) || titleWithoutModel(text, first.attachments.map((file) => file.name), maxChars)
      if (title.length === 0 || (await api.sessions.get(sessionId)).meta.title !== null) return
      await api.sessions.rename(sessionId, title)
    }

    function start(sessionId: string, branchId: string | undefined, ask: typeof modelTitle): Promise<void> {
      const pending = inFlight.get(sessionId)
      if (pending !== undefined) return pending
      const task = name(sessionId, branchId, ask)
        .catch((error) => api.log.warn('auto-title failed', { sessionId, err: error }))
        .finally(() => inFlight.delete(sessionId))
      inFlight.set(sessionId, task)
      return task
    }

    async function nameOldSessions(): Promise<void> {
      for (const card of await api.sessions.list()) {
        if (card.title === null && card.lastUserMessageAt != null) await start(card.id, undefined, async () => '')
      }
    }

    api.stages.observe('turnSetup', ({ sessionId, branchId }: TurnSetup) => {
      void start(sessionId, branchId, modelTitle)
    })

    void nameOldSessions().catch((error) => api.log.warn('auto-title failed for old sessions', { err: error }))
  },
})

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
}
