import type { SessionCard } from '@onething/contract/session'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { WECHAT_NEW_SESSION_KIND, wechatPayloadSchema, type WechatEvent, type WechatPayload } from './wechat-inbound.js'
import type { WechatOutbox } from './wechat-outbox.js'

export const WECHAT_CHANNEL = 'wechat'
export const NEW_SESSION_REPLY = '已开新会话'
const REASON_CHARS = 60

export interface WechatConversationsDeps {
  readonly api: ExtensionApi
  readonly outbox: WechatOutbox
  readonly failed: (reason: string) => void
}

export function currentOf(cards: readonly SessionCard[]): SessionCard | null {
  const live = cards.filter((card) => !card.archived && !card.deleted)
  return live.reduce<SessionCard | null>((best, card) => (best === null || (card.createdAt ?? 0) > (best.createdAt ?? 0) ? card : best), null)
}

export function finalTextOf(message: FoldedAssistantMessage): string {
  const texts = message.parts.flatMap((part) => (part.kind === 'text' && typeof part.content === 'string' ? [{ requestIndex: part.requestIndex, text: part.content }] : []))
  const last = texts.at(-1)?.requestIndex
  return texts.filter((part) => part.requestIndex === last).map((part) => part.text).join('')
}

export function failureReply(reason: string): string {
  const first = reason.split(/[。.!！?？\n]/).map((piece) => piece.trim()).find((piece) => piece.length > 0) ?? reason.trim()
  const short = Array.from(first).slice(0, REASON_CHARS).join('')
  return `这一轮没成:${short.length > 0 ? short : '原因不明'}`
}

export class WechatConversations {
  constructor(private readonly deps: WechatConversationsDeps) {}

  async handle(event: WechatEvent): Promise<void> {
    const payload = wechatPayloadSchema.safeParse(event.data.payload)
    if (!payload.success) {
      this.deps.api.log.warn('wechat event payload unreadable', { seq: event.seq })
      return
    }
    if (event.data.kind === WECHAT_NEW_SESSION_KIND) {
      await this.open(payload.data)
      void this.deps.outbox.say(payload.data.from, NEW_SESSION_REPLY)
      return
    }
    const current = currentOf(await this.cardsOf(payload.data.from))
    const sessionId = current?.id ?? await this.open(payload.data)
    try {
      await this.deps.api.sessions.send(sessionId, payload.data.text)
    } catch (err) {
      this.deps.api.log.warn('wechat message not sent into session', { sessionId, err: err instanceof Error ? err.name : typeof err })
      if (!(err instanceof Error && err.name === 'RunRejectedError')) this.deps.failed(`消息没进会话:${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async observe(sessionId: string, record: SealedSessionRecord): Promise<void> {
    if (record.type !== 'run/end' && record.type !== 'run/rejected') return
    const peer = await this.peerOf(sessionId)
    if (peer === null) return
    const reply = await this.replyOf(sessionId, record)
    if (reply === null) return
    await this.deps.outbox.say(peer, reply)
  }

  private async replyOf(sessionId: string, record: SealedSessionRecord): Promise<string | null> {
    if (record.type === 'run/rejected') return failureReply(record.data.reason)
    if (record.type !== 'run/end') return null
    if (record.data.outcome === 'aborted') return failureReply('被中止了')
    if (record.data.outcome === 'failed') return failureReply(record.data.error?.message ?? '原因不明')
    const message = (await this.deps.api.sessions.get(sessionId)).messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant' && m.id === record.data.runId)
    const text = message === undefined ? '' : finalTextOf(message)
    if (text.trim().length === 0) {
      this.deps.api.log.info('wechat reply empty, nothing sent', { sessionId, runId: record.data.runId })
      return null
    }
    return text
  }

  private async peerOf(sessionId: string): Promise<string | null> {
    const card = (await this.deps.api.sessions.list({ channel: { id: WECHAT_CHANNEL } })).find((c) => c.id === sessionId)
    return card?.channel?.peer.id ?? null
  }

  private cardsOf(peerId: string): Promise<readonly SessionCard[]> {
    return this.deps.api.sessions.list({ channel: { id: WECHAT_CHANNEL, peerId } })
  }

  private async open(payload: WechatPayload): Promise<string> {
    const { id } = await this.deps.api.sessions.create({
      kind: 'chat',
      title: `微信 · ${payload.name ?? payload.from}`,
      channel: { peer: { kind: 'user', id: payload.from, ...(payload.name === undefined ? {} : { name: payload.name }) } },
    })
    this.deps.api.log.info('wechat session opened', { sessionId: id })
    return id
  }
}
