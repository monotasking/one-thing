import { ContractError } from '@onething/contract/contract-define'
import type { SessionCard } from '@onething/contract/session'
import type { NoticePosted, SealedSessionRecord } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { ASK_HANDLED_REPLY, ASK_REFUSED_REPLY, answeredReply, askPrompt, unknownNumberReply, whichPrompt, type ApprovalVerdict, type WechatApprovals } from './wechat-approvals.js'
import { WECHAT_NEW_SESSION_KIND, wechatPayloadSchema, type WechatEvent, type WechatPayload } from './wechat-inbound.js'
import type { OutboxDraft, WechatOutbox } from './wechat-outbox.js'
import type { WechatLanding } from './wechat-landing.js'
import type { WechatState } from './wechat-state.js'

export const WECHAT_CHANNEL = 'wechat'
export const NEW_SESSION_REPLY = '已开新会话'
export const HELD_REPLY = '几个会话互相叫醒太多轮了,先停在这里。你说一句(比如「继续」),我再接着做。'
export const DEFAULT_SOURCE = 'onething'
const WECHAT_PICK_ATTEMPTS = 3

type Notice = NoticePosted['data']

type ApprovalAnswer = Exclude<ApprovalVerdict, { readonly kind: 'chat' }>

interface PendingAsk {
  readonly id: string
  readonly sessionId: string
  readonly requestId: string
  readonly source: string
  readonly effects: readonly string[]
  readonly title: string
}

const WATCHED: ReadonlySet<string> = new Set(['notice/posted', 'permission/asked', 'permission/answered'])

function isWatched(record: SealedSessionRecord): boolean {
  return WATCHED.has(record.type) || (record.type === 'message/user' && record.data.held === true)
}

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

export function sourceOf(from: Pick<Notice['from'], 'title'>): string {
  const title = from.title?.trim() ?? ''
  return title.length === 0 ? DEFAULT_SOURCE : title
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
    if (!isWatched(record)) return Promise.resolve()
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
        const missed = (await api.ledger.read(card.id, { after: through })).filter(isWatched)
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
    const card = await this.cardOf(sessionId)
    const peer = card?.channel?.peer.id
    if (card === null || peer === undefined) return
    const through = this.deps.state.relayedThrough(sessionId)
    if (through !== null && record.seq <= through) return
    if (record.type === 'message/user') await this.deps.outbox.enqueue(peer, { kind: 'text', id: `held:${record.data.id}`, text: HELD_REPLY })
    const pending = this.pendingOf(card, record)
    if (pending !== null) await this.relay(peer, pending)
    await this.deps.state.setRelayed(sessionId, record.seq)
  }

  private pendingOf(card: SessionCard, record: SealedSessionRecord): PendingAsk | null {
    if (record.type === 'permission/asked') {
      return { id: `ask:${card.id}:${record.data.requestId}`, sessionId: card.id, requestId: record.data.requestId, source: sourceOf({ title: card.title ?? undefined }), effects: record.data.effects, title: record.data.title }
    }
    if (record.type !== 'notice/posted' || record.data.kind !== 'permission') return null
    const notice = record.data
    if (notice.requestId === undefined) {
      this.deps.api.log.warn('wechat permission notice without request id, skipped')
      return null
    }
    return { id: `notice:${notice.id}`, sessionId: notice.from.sessionId, requestId: notice.requestId, source: sourceOf(notice.from), effects: notice.effects ?? [], title: notice.text }
  }

  private async relay(peer: string, pending: PendingAsk): Promise<void> {
    const { api, approvals, outbox } = this.deps
    const { ask, numbered } = await approvals.add(peer, { sessionId: pending.sessionId, requestId: pending.requestId, source: pending.source, effects: pending.effects, title: pending.title })
    if (ask.closed) {
      api.log.info('wechat ask already answered, prompt not sent')
      return
    }
    await outbox.enqueue(peer, { kind: 'text', id: pending.id, text: askPrompt(ask, numbered), ask: { sessionId: ask.sessionId, requestId: ask.requestId } })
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

  private async cardOf(sessionId: string): Promise<SessionCard | null> {
    return (await this.deps.api.sessions.list({ channel: { id: WECHAT_CHANNEL } })).find((c) => c.id === sessionId) ?? null
  }

  private cardsOf(peerId: string, spaceId: string): Promise<readonly SessionCard[]> {
    return this.deps.api.sessions.list({ channel: { id: WECHAT_CHANNEL, peerId }, spaceId })
  }

  private async open(payload: WechatPayload): Promise<string> {
    const { api } = this.deps
    const { id, spaceId } = await this.deps.landing.create(async (spaceId) => (await api.sessions.create({
      kind: 'project',
      spaceId,
      title: `微信 · ${payload.name ?? payload.from}`,
      channel: { peer: { kind: 'user', id: payload.from, ...(payload.name === undefined ? {} : { name: payload.name }) } },
    })).id)
    await this.deps.state.setRelayed(id, 0)
    api.log.info('wechat session opened', { sessionId: id, spaceId })
    return id
  }
}
