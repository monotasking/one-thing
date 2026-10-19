import { z } from 'zod'
import type { InboxEventReceived, SealedInboxRecord } from '@onething/contract/inbox-records'
import type { ExtensionApi, InboxSource } from '@onething/backend-next/extension'
import { isFromBot, isGroupMessage, textOf, type IlinkMessage } from './wechat-ilink.js'
import type { WechatSettings } from './wechat-settings.js'
import type { WechatState } from './wechat-state.js'

export const WECHAT_MESSAGE_KIND = 'message'
export const WECHAT_NEW_SESSION_KIND = 'new-session'
export const WECHAT_RATE_LIMIT = 10
export const WECHAT_RATE_WINDOW_MS = 60_000

const NEW_SESSION_WORDS: ReadonlySet<string> = new Set(['新会话', '/new', '／new'])

const NAME_FIELDS = ['remark_name', 'from_user_remark_name', 'nickname', 'nick_name', 'from_user_nickname', 'from_user_nick_name', 'sender_nickname', 'sender_name', 'from_user_name'] as const

export const wechatPayloadSchema = z.object({ from: z.string().min(1), name: z.string().optional(), text: z.string(), messageId: z.string() })

export type WechatPayload = z.infer<typeof wechatPayloadSchema>

export type WechatEvent = SealedInboxRecord & InboxEventReceived

export interface Inbound {
  readonly from: string
  readonly name?: string
  readonly text: string
  readonly messageId: string
  readonly contextToken: string | null
}

export function isNewSessionCommand(text: string): boolean {
  return NEW_SESSION_WORDS.has(text.trim())
}

export function inboundOf(message: IlinkMessage, now: number): Inbound | null {
  const from = typeof message.from_user_id === 'string' && message.from_user_id.length > 0 ? message.from_user_id : null
  if (from === null || isFromBot(message) || isGroupMessage(message)) return null
  const text = textOf(message)
  if (text === null) return null
  const name = nameOf(message, from)
  const rawId = message.message_id ?? message.seq
  return {
    from, text,
    ...(name === null ? {} : { name }),
    messageId: rawId === undefined ? `${from}@${message.create_time_ms ?? now}` : String(rawId),
    contextToken: typeof message.context_token === 'string' && message.context_token.length > 0 ? message.context_token : null,
  }
}

function nameOf(message: IlinkMessage, from: string): string | null {
  for (const field of NAME_FIELDS) {
    const value = message[field]
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed.length > 0 && trimmed !== from) return trimmed.slice(0, 64)
  }
  return null
}

export function isWechatEvent(record: SealedInboxRecord, source: string): record is WechatEvent {
  return record.type === 'event/received' && record.data.source === source
}

export interface WechatInboundDeps {
  readonly api: ExtensionApi
  readonly source: InboxSource
  readonly state: WechatState
  readonly handle: (event: WechatEvent) => Promise<void>
}

export class WechatInbound {
  private readonly recent = new Map<string, number[]>()
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly deps: WechatInboundDeps) {}

  async accept(messages: readonly IlinkMessage[]): Promise<void> {
    const { api, source, state } = this.deps
    const allowlist = new Set(api.settings.get<WechatSettings>().allowlist)
    const dropped = { group: 0, unreadable: 0, outside: 0, limited: 0 }
    for (const message of messages) {
      if (isGroupMessage(message)) { dropped.group += 1; continue }
      const inbound = inboundOf(message, api.clock.now())
      if (inbound === null) { dropped.unreadable += 1; continue }
      if (!allowlist.has(inbound.from)) { dropped.outside += 1; continue }
      if (!this.admit(inbound.from)) { dropped.limited += 1; continue }
      if (inbound.contextToken !== null) await state.setContact(inbound.from, { contextToken: inbound.contextToken, ...(inbound.name === undefined ? {} : { name: inbound.name }) })
      const payload: WechatPayload = { from: inbound.from, ...(inbound.name === undefined ? {} : { name: inbound.name }), text: inbound.text, messageId: inbound.messageId }
      await source.receive(isNewSessionCommand(inbound.text) ? WECHAT_NEW_SESSION_KIND : WECHAT_MESSAGE_KIND, payload, { dedupeKey: inbound.messageId })
    }
    if (dropped.group > 0) api.log.info('wechat messages dropped', { reason: 'group-chat', count: dropped.group })
    if (dropped.unreadable > 0) api.log.info('wechat messages skipped', { reason: 'not-text', count: dropped.unreadable })
    if (dropped.outside > 0) api.log.info('wechat messages dropped', { reason: 'not-allowlisted', count: dropped.outside })
    if (dropped.limited > 0) api.log.info('wechat messages dropped', { reason: 'rate-limited', count: dropped.limited })
    await this.drain()
  }

  async recover(): Promise<void> {
    const { api, state } = this.deps
    if (state.throughSeq() === null) await state.setThroughSeq((await api.inbox.read()).at(-1)?.seq ?? 0)
    await this.drain()
  }

  drain(): Promise<void> {
    const run = this.queue.then(() => this.handlePending())
    this.queue = run.catch((err: unknown) => { this.deps.api.log.warn('wechat inbox drain failed', { err }) })
    return run
  }

  private async handlePending(): Promise<void> {
    const { api, source, state } = this.deps
    for (const record of await api.inbox.read({ after: state.throughSeq() ?? 0 })) {
      if (isWechatEvent(record, source.source)) {
        try {
          await this.deps.handle(record)
        } catch (err) {
          api.log.warn('wechat event not handled', { seq: record.seq, kind: record.data.kind, err })
        }
      }
      await state.setThroughSeq(record.seq)
    }
  }

  private admit(peerId: string): boolean {
    const now = this.deps.api.clock.now()
    const window = (this.recent.get(peerId) ?? []).filter((at) => now - at < WECHAT_RATE_WINDOW_MS)
    if (window.length >= WECHAT_RATE_LIMIT) {
      this.recent.set(peerId, window)
      return false
    }
    this.recent.set(peerId, [...window, now])
    return true
  }
}
