import { ContractError } from '@onething/contract/contract-define'
import type { SessionCard } from '@onething/contract/session'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { NoticePosted, SealedSessionRecord } from '@onething/contract/session-records'
import { failureReply, finalTextOf } from '@onething/contract/session-turns'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { ASK_HANDLED_REPLY, ASK_REFUSED_REPLY, answeredReply, askPrompt, unknownNumberReply, whichPrompt, type ApprovalVerdict, type WechatApprovals } from './wechat-approvals.js'
import { WECHAT_NEW_SESSION_KIND, wechatPayloadSchema, type WechatEvent, type WechatPayload } from './wechat-inbound.js'
import type { OutboxDraft, WechatOutbox } from './wechat-outbox.js'
import type { WechatLanding } from './wechat-landing.js'
import type { WechatState } from './wechat-state.js'

export const WECHAT_CHANNEL = 'wechat'
export const NEW_SESSION_REPLY = '已开新会话'
export const DEFAULT_SOURCE = 'onething'
const WECHAT_PICK_ATTEMPTS = 3

type Notice = NoticePosted['data']

type ApprovalAnswer = Exclude<ApprovalVerdict, { readonly kind: 'chat' }>

const WATCHED: ReadonlySet<string> = new Set(['run/end', 'run/rejected', 'notice/posted', 'permission/answered'])

export interface WechatConversationsDeps {
  readonly api: ExtensionApi
  readonly outbox: WechatOutbox
  readonly approvals: WechatApprovals
  readonly state: WechatState
  readonly landing: WechatLanding
  readonly failed: (reason: string) => void
}

export function currentOf(cards: readonly SessionCard[]): SessionCard | null {
  const live = cards.filter((card) => !card.archived && !card.deleted)
  return live.reduce<SessionCard | null>((best, card) => (best === null || (card.createdAt ?? 0) > (best.createdAt ?? 0) ? card : best), null)
}

function sessionGone(err: unknown): boolean {
  return err instanceof ContractError && err.code === 'SESSION_NOT_FOUND'
}

export function sourceOf(from: Notice['from']): string {
  const title = from.title?.trim() ?? ''
  return title.length === 0 ? DEFAULT_SOURCE : title
}

export function noticeText(notice: Notice): string {
  return `【${sourceOf(notice.from)}】\n${notice.text}`
}

export function noticeDrafts(notice: Notice): OutboxDraft[] {
  const attachments = notice.kind === 'file' ? notice.attachments ?? [] : []
  if (attachments.length === 0) return [{ kind: 'text', id: `notice:${notice.id}`, text: noticeText(notice) }]
  return attachments.map((file, index): OutboxDraft => ({ kind: 'file', id: `notice:${notice.id}:${index}`, caption: index === 0 ? noticeText(notice) : '', file }))
}

export class WechatConversations {
  private observing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: WechatConversationsDeps) {}

  async handle(event: WechatEvent): Promise<void> {
    const { api, approvals, outbox } = this.deps
    const parsed = wechatPayloadSchema.safeParse(event.data.payload)
    if (!parsed.success) {
      api.log.warn('wechat event payload unreadable', { seq: event.seq })
      return
    }
    const payload = parsed.data
    if (event.data.kind === WECHAT_NEW_SESSION_KIND) {
      await this.open(payload)
      await outbox.enqueue(payload.from, { kind: 'text', id: `receipt:${payload.messageId}`, text: NEW_SESSION_REPLY })
      return
    }
    const verdict = approvals.verdict(payload.from, payload.text)
    if (verdict.kind !== 'chat') {
      await outbox.enqueue(payload.from, { kind: 'text', id: `receipt:${payload.messageId}`, text: await this.answer(payload.from, verdict) })
      return
    }
    await approvals.acknowledge(payload.from)
    for (let attempt = 1; ; attempt++) {
      const current = currentOf(await this.cardsOf(payload.from, this.deps.landing.spot().spaceId))
      const sessionId = current?.id ?? await this.open(payload)
      try {
        await api.sessions.send(sessionId, payload.text)
        return
      } catch (err) {
        if (sessionGone(err) && attempt < WECHAT_PICK_ATTEMPTS) {
          api.log.info('wechat session gone before the message went in, picking again', { sessionId, attempt })
          continue
        }
        api.log.warn('wechat message not sent into session', { sessionId, attempt, err: err instanceof Error ? err.name : typeof err })
        if (!(err instanceof Error && err.name === 'RunRejectedError')) this.deps.failed(`消息没进会话:${err instanceof Error ? err.message : String(err)}`)
        return
      }
    }
  }

  observe(sessionId: string, record: SealedSessionRecord): Promise<void> {
    if (!WATCHED.has(record.type)) return Promise.resolve()
    return this.serially(() => this.observeNow(sessionId, record), { sessionId, type: record.type })
  }

  catchUp(): Promise<void> {
    return this.serially(async () => {
      const { api, state } = this.deps
      for (const card of await api.sessions.list({ channel: { id: WECHAT_CHANNEL } })) {
        const through = state.relayedThrough(card.id)
        if (through === null) {
          await state.setRelayed(card.id, card.lastSeq)
          continue
        }
        if (card.lastSeq <= through) continue
        const missed = (await api.ledger.read(card.id, { after: through })).filter((record) => WATCHED.has(record.type))
        if (missed.length > 0) api.log.info('wechat catching up on channel session', { sessionId: card.id, records: missed.length })
        for (const record of missed) await this.observeNow(card.id, record)
      }
    }, { sessionId: null, type: 'catch-up' })
  }

  private serially(work: () => Promise<void>, about: { readonly sessionId: string | null; readonly type: string }): Promise<void> {
    const run = this.observing.then(work)
    this.observing = run.catch((err: unknown) => { this.deps.api.log.warn('wechat session record not relayed', { ...about, err }) })
    return this.observing
  }

  private async observeNow(sessionId: string, record: SealedSessionRecord): Promise<void> {
    if (record.type === 'permission/answered') {
      await this.deps.approvals.close(sessionId, record.data.requestId)
      return
    }
    const peer = await this.peerOf(sessionId)
    if (peer === null) return
    const through = this.deps.state.relayedThrough(sessionId)
    if (through !== null && record.seq <= through) return
    await this.relay(sessionId, peer, record)
    await this.deps.state.setRelayed(sessionId, record.seq)
  }

  private async relay(sessionId: string, peer: string, record: SealedSessionRecord): Promise<void> {
    if (record.type === 'notice/posted') {
      await this.relayNotice(peer, record.data)
      return
    }
    if (record.type !== 'run/end' && record.type !== 'run/rejected') return
    const reply = await this.replyOf(sessionId, record)
    if (reply !== null) await this.deps.outbox.enqueue(peer, { kind: 'text', id: `run:${sessionId}:${record.data.runId}`, text: reply })
  }

  private async relayNotice(peer: string, notice: Notice): Promise<void> {
    const { api, approvals, outbox } = this.deps
    if (notice.kind !== 'permission') {
      for (const draft of noticeDrafts(notice)) await outbox.enqueue(peer, draft)
      return
    }
    if (notice.requestId === undefined) {
      api.log.warn('wechat permission notice without request id, skipped')
      return
    }
    const { ask, numbered } = await approvals.add(peer, { sessionId: notice.from.sessionId, requestId: notice.requestId, source: sourceOf(notice.from), effects: notice.effects ?? [], title: notice.text })
    if (ask.closed) {
      api.log.info('wechat ask already answered, prompt not sent')
      return
    }
    await outbox.enqueue(peer, { kind: 'text', id: `notice:${notice.id}`, text: askPrompt(ask, numbered), ask: { sessionId: ask.sessionId, requestId: ask.requestId } })
  }

  private async answer(peer: string, verdict: ApprovalAnswer): Promise<string> {
    const { api, approvals } = this.deps
    if (verdict.kind === 'which') return whichPrompt(verdict.waiting)
    if (verdict.kind === 'unknown') return unknownNumberReply(verdict.n, verdict.waiting)
    if (verdict.kind === 'handled') {
      await approvals.acknowledge(peer)
      return ASK_HANDLED_REPLY
    }
    const { ask, decision } = verdict
    let answered: boolean
    try {
      answered = await api.sessions.respondPermission(ask.sessionId, ask.requestId, decision)
    } catch (err) {
      api.log.warn('wechat approval refused', { err: err instanceof Error ? err.name : typeof err })
      await approvals.settle(peer, ask.n)
      return ASK_REFUSED_REPLY
    }
    await approvals.settle(peer, ask.n)
    api.log.info('wechat approval answered', { decision, answered })
    return answered ? answeredReply(decision) : ASK_HANDLED_REPLY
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

  private cardsOf(peerId: string, spaceId: string): Promise<readonly SessionCard[]> {
    return this.deps.api.sessions.list({ channel: { id: WECHAT_CHANNEL, peerId }, spaceId })
  }

  private async open(payload: WechatPayload): Promise<string> {
    const { api } = this.deps
    const { id, spaceId } = await this.deps.landing.create(async (spaceId) => (await api.sessions.create({
      kind: 'chat',
      spaceId,
      title: `微信 · ${payload.name ?? payload.from}`,
      channel: { peer: { kind: 'user', id: payload.from, ...(payload.name === undefined ? {} : { name: payload.name }) } },
    })).id)
    await this.deps.state.setRelayed(id, 0)
    api.log.info('wechat session opened', { sessionId: id, spaceId })
    return id
  }
}
