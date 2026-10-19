import { createHash } from 'node:crypto'
import { z } from 'zod'
import { NOTICE_ATTACHMENT_MAX_BYTES, type NoticeAttachment } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { IlinkHttpError, ILINK_RATE_LIMITED, ILINK_STALE_TOKEN, postItem, textItem, type IlinkBase, type IlinkItem } from './wechat-ilink.js'
import { WechatUploadError, mediaItemOf, uploadMedia } from './wechat-media.js'
import type { WechatState } from './wechat-state.js'
import { deadline, pause } from './wechat-wait.js'

export const WECHAT_SEGMENT_CHARS = 2000
export const WECHAT_SEND_GAP_MS = 1_000
export const WECHAT_RATE_LIMIT_BACKOFF_MS = 3_000
export const WECHAT_SEND_ATTEMPTS = 4
export const WECHAT_RESEND_BASE_MS = 3_000
export const WECHAT_RESEND_CAP_MS = 5 * 60_000
export const WECHAT_SENT_MEMORY = 200
export const WECHAT_MEDIA_MAX_BYTES = NOTICE_ATTACHMENT_MAX_BYTES
export const WECHAT_OUTBOX_PREFIX = 'outbox-'
const SEND_TIMEOUT_MS = 30_000
const SOFT_CUT_RATIO = 0.5
const SENTENCE_END = /[。.!！?？]/

const askRefSchema = z.object({ sessionId: z.string(), requestId: z.string() })
const attachmentSchema = z.object({ path: z.string(), name: z.string(), mime: z.string(), bytes: z.number().int().nonnegative() })
const entrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), id: z.string(), text: z.string(), ask: askRefSchema.optional(), at: z.number(), done: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('file'), id: z.string(), caption: z.string(), file: attachmentSchema, at: z.number(), done: z.number().int().nonnegative() }),
])
const queueFileSchema = z.object({ peerId: z.string().min(1), pending: z.array(entrySchema), sent: z.array(z.string()) })

export type OutboxEntry = z.infer<typeof entrySchema>
export type OutboxAskRef = z.infer<typeof askRefSchema>
export type OutboxQueueFile = z.infer<typeof queueFileSchema>

export type OutboxDraft =
  | { readonly kind: 'text'; readonly id: string; readonly text: string; readonly ask?: OutboxAskRef }
  | { readonly kind: 'file'; readonly id: string; readonly caption: string; readonly file: NoticeAttachment }

export interface WechatLogin {
  readonly botToken: string
  readonly base: string
}

export interface WechatOutboxDeps {
  readonly api: ExtensionApi
  readonly state: WechatState
  readonly ilink: IlinkBase
  readonly login: () => Promise<WechatLogin | null>
  readonly failed: (reason: string) => void
  readonly pausedUntil: () => number | null
  readonly stale: () => number
  readonly wanted: (ask: OutboxAskRef) => Promise<boolean>
}

type Delivery =
  | { readonly kind: 'sent' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'dropped'; readonly reason: string }
  | { readonly kind: 'retry'; readonly reason: string }
  | { readonly kind: 'stopped' }

type Posted = { readonly kind: 'ok' } | { readonly kind: 'stopped' } | { readonly kind: 'failed'; readonly retry: boolean; readonly reason: string }

interface Part {
  readonly label: string
  readonly item: () => Promise<IlinkItem>
}

interface Recipient {
  readonly login: WechatLogin
  readonly peerId: string
  readonly contextToken: string
}

export function splitText(text: string, limit = WECHAT_SEGMENT_CHARS): string[] {
  const chars = Array.from(text)
  const segments: string[] = []
  let start = 0
  while (chars.length - start > limit) {
    const window = chars.slice(start, start + limit)
    const floor = Math.floor(limit * SOFT_CUT_RATIO)
    const cut = lastIndexWhere(window, (c) => c === '\n', floor) ?? lastIndexWhere(window, (c) => SENTENCE_END.test(c), floor) ?? limit - 1
    segments.push(window.slice(0, cut + 1).join(''))
    start += cut + 1
  }
  segments.push(chars.slice(start).join(''))
  return segments.filter((segment) => segment.trim().length > 0)
}

function lastIndexWhere(chars: readonly string[], test: (c: string) => boolean, floor: number): number | null {
  for (let i = chars.length - 1; i >= floor; i--) if (test(chars[i])) return i
  return null
}

export function outboxFileOf(peerId: string): string {
  return `${WECHAT_OUTBOX_PREFIX}${createHash('sha256').update(peerId).digest('hex').slice(0, 24)}.json`
}

export function clientIdOf(partKey: string): string {
  return `onething-${createHash('sha256').update(partKey).digest('hex').slice(0, 32)}`
}

export function resendDelayMs(failures: number): number {
  return Math.min(WECHAT_RESEND_BASE_MS * 2 ** Math.max(0, failures - 1), WECHAT_RESEND_CAP_MS)
}

class PeerQueue {
  readonly file: string
  readonly controller = new AbortController()
  lastSentAt: number | null = null
  failures = 0
  worker: Promise<void> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly api: ExtensionApi, readonly peerId: string, private pending: OutboxEntry[], private sent: string[]) {
    this.file = outboxFileOf(peerId)
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  head(): OutboxEntry | null {
    return this.pending[0] ?? null
  }

  size(): number {
    return this.pending.length
  }

  knows(id: string): boolean {
    return this.sent.includes(id) || this.pending.some((entry) => entry.id === id)
  }

  push(entry: OutboxEntry): Promise<void> {
    this.pending = [...this.pending, entry]
    return this.persist()
  }

  markDone(id: string, done: number): Promise<void> {
    this.pending = this.pending.map((entry) => (entry.id === id ? { ...entry, done } : entry))
    return this.persist()
  }

  finish(id: string): Promise<void> {
    this.pending = this.pending.filter((entry) => entry.id !== id)
    this.sent = [...this.sent.filter((known) => known !== id), id].slice(-WECHAT_SENT_MEMORY)
    return this.persist()
  }

  flushed(): Promise<void> {
    return this.writing
  }

  private persist(): Promise<void> {
    const snapshot: OutboxQueueFile = { peerId: this.peerId, pending: this.pending, sent: this.sent }
    const run = this.writing.then(() => this.api.storage.writeJson('truth', this.file, snapshot))
    this.writing = run.catch((err: unknown) => { this.api.log.warn('wechat outbox write failed', { err }) })
    return this.writing
  }
}

export class WechatOutbox {
  private readonly queues = new Map<string, PeerQueue>()
  private closed = false

  private constructor(private readonly deps: WechatOutboxDeps) {}

  static async open(deps: WechatOutboxDeps): Promise<WechatOutbox> {
    const outbox = new WechatOutbox(deps)
    const { api } = deps
    for (const name of await api.storage.list('truth')) {
      if (!name.startsWith(WECHAT_OUTBOX_PREFIX)) continue
      const parsed = queueFileSchema.safeParse(await api.storage.readJson('truth', name).catch(() => null))
      if (!parsed.success || outboxFileOf(parsed.data.peerId) !== name) {
        api.log.warn('wechat outbox file unreadable, skipped', { name })
        continue
      }
      outbox.queues.set(parsed.data.peerId, new PeerQueue(api, parsed.data.peerId, parsed.data.pending, parsed.data.sent))
    }
    for (const queue of outbox.queues.values()) {
      if (queue.size() === 0) continue
      api.log.info('wechat outbox resuming', { pending: queue.size() })
      outbox.kick(queue)
    }
    return outbox
  }

  async enqueue(peerId: string, draft: OutboxDraft): Promise<void> {
    if (this.closed) return
    const queue = this.queueOf(peerId)
    if (queue.knows(draft.id)) {
      this.deps.api.log.info('wechat message already queued or sent, skipped', { kind: draft.kind })
      return
    }
    await queue.push({ ...draft, at: this.deps.api.clock.now(), done: 0 })
    this.kick(queue)
  }

  pending(peerId: string): number {
    return this.queues.get(peerId)?.size() ?? 0
  }

  async clear(): Promise<void> {
    const queues = [...this.queues.values()]
    this.queues.clear()
    for (const queue of queues) {
      queue.controller.abort()
      await queue.worker
      await queue.flushed()
      await this.deps.api.storage.remove('truth', queue.file)
    }
  }

  async close(): Promise<void> {
    this.closed = true
    const queues = [...this.queues.values()]
    for (const queue of queues) queue.controller.abort()
    for (const queue of queues) {
      await queue.worker
      await queue.flushed()
    }
  }

  private queueOf(peerId: string): PeerQueue {
    const existing = this.queues.get(peerId)
    if (existing !== undefined) return existing
    const queue = new PeerQueue(this.deps.api, peerId, [], [])
    this.queues.set(peerId, queue)
    return queue
  }

  private kick(queue: PeerQueue): void {
    if (queue.worker !== null || this.closed || queue.signal.aborted) return
    queue.worker = this.drain(queue).then(
      () => true,
      (err: unknown) => {
        this.deps.api.log.warn('wechat outbox worker crashed', { err })
        return false
      },
    ).then((healthy) => {
      queue.worker = null
      if (healthy && queue.size() > 0) this.kick(queue)
    })
  }

  private async drain(queue: PeerQueue): Promise<void> {
    const { api } = this.deps
    for (let entry = queue.head(); entry !== null && !queue.signal.aborted; entry = queue.head()) {
      await this.waitWhilePaused(queue.signal)
      if (queue.signal.aborted) return
      const delivery = await this.deliver(queue, entry)
      if (delivery.kind === 'stopped') return
      if (delivery.kind === 'retry') {
        queue.failures += 1
        const delayMs = resendDelayMs(queue.failures)
        api.log.warn('wechat send failed, will resend', { kind: entry.kind, failures: queue.failures, delayMs, reason: delivery.reason })
        this.deps.failed(`${delivery.reason};${Math.ceil(delayMs / 1000)} 秒后自动重发`)
        await pause(api.clock, delayMs, queue.signal)
        continue
      }
      queue.failures = 0
      if (delivery.kind === 'dropped') {
        api.log.warn('wechat message dropped', { kind: entry.kind, reason: delivery.reason })
        this.deps.failed(delivery.reason)
      } else if (delivery.kind === 'skipped') {
        api.log.info('wechat ask prompt skipped, already answered')
      } else {
        api.log.info('wechat message sent', { kind: entry.kind })
      }
      await queue.finish(entry.id)
    }
  }

  private async waitWhilePaused(signal: AbortSignal): Promise<void> {
    const { clock } = this.deps.api
    for (let until = this.deps.pausedUntil(); until !== null && !signal.aborted; until = this.deps.pausedUntil()) {
      await pause(clock, Math.max(1, until - clock.now()), signal)
    }
  }

  private async deliver(queue: PeerQueue, entry: OutboxEntry): Promise<Delivery> {
    if (entry.kind === 'text' && entry.ask !== undefined && !(await this.deps.wanted(entry.ask))) return { kind: 'skipped' }
    const login = await this.deps.login()
    if (login === null) return { kind: 'dropped', reason: '没登录微信,要发的消息没发出去' }
    const contact = this.deps.state.contact(queue.peerId)
    if (contact === null) return { kind: 'dropped', reason: '没有对方最近一条消息给的 context_token,要发给他的消息没发出去' }
    const recipient: Recipient = { login, peerId: queue.peerId, contextToken: contact.contextToken }
    const parts = this.partsOf(queue, entry, login)
    for (let index = entry.done; index < parts.length; index++) {
      const part = parts[index]
      let item: IlinkItem
      try {
        item = await part.item()
      } catch (err) {
        if (queue.signal.aborted) return { kind: 'stopped' }
        const retry = !(err instanceof WechatUploadError) || err.retry
        return { kind: retry ? 'retry' : 'dropped', reason: `${part.label}没发出去:${errorText(err)}` }
      }
      const posted = await this.post(queue, recipient, item, `${entry.id}#${index}`)
      if (posted.kind === 'stopped') return posted
      if (posted.kind === 'failed') return { kind: posted.retry ? 'retry' : 'dropped', reason: `${part.label}没发出去:${posted.reason}` }
      await queue.markDone(entry.id, index + 1)
    }
    return { kind: 'sent' }
  }

  private partsOf(queue: PeerQueue, entry: OutboxEntry, login: WechatLogin): Part[] {
    const text = entry.kind === 'text' ? entry.text : entry.caption
    const segments = splitText(text)
    const textParts = segments.map((segment, index): Part => ({ label: `消息的第 ${index + 1}/${segments.length} 段`, item: () => Promise.resolve(textItem(segment)) }))
    if (entry.kind === 'text') return textParts
    const { file } = entry
    return [...textParts, { label: `文件「${file.name}」`, item: () => this.mediaItem(queue, file, login) }]
  }

  private async mediaItem(queue: PeerQueue, file: NoticeAttachment, login: WechatLogin): Promise<IlinkItem> {
    const { api, ilink } = this.deps
    if (file.bytes > WECHAT_MEDIA_MAX_BYTES) throw new WechatUploadError(`有 ${file.bytes} 字节,超过 ${WECHAT_MEDIA_MAX_BYTES / 1024 / 1024}MB`, false)
    let bytes: Buffer | null
    try {
      bytes = await api.files.readBytes(file.path, WECHAT_MEDIA_MAX_BYTES)
    } catch (err) {
      throw new WechatUploadError(errorText(err), false)
    }
    if (bytes === null) throw new WechatUploadError('文件读不到了', false)
    const media = { name: file.name, mime: file.mime, bytes }
    const uploaded = await uploadMedia({ api, ilink, login, signal: queue.signal }, queue.peerId, media)
    return mediaItemOf(media, uploaded)
  }

  private async post(queue: PeerQueue, recipient: Recipient, item: IlinkItem, partKey: string): Promise<Posted> {
    const { api } = this.deps
    for (let attempt = 1; attempt <= WECHAT_SEND_ATTEMPTS; attempt++) {
      await this.waitGap(queue)
      if (queue.signal.aborted) return { kind: 'stopped' }
      const limit = deadline(api.clock, SEND_TIMEOUT_MS, queue.signal)
      let ret: number | null
      try {
        ret = (await postItem(recipient.login.base, recipient.login.botToken, { to: recipient.peerId, contextToken: recipient.contextToken, clientId: clientIdOf(partKey), item }, limit.signal)).ret
      } catch (err) {
        if (queue.signal.aborted) return { kind: 'stopped' }
        return { kind: 'failed', retry: retryable(err), reason: limit.timedOut() ? 'sendmessage 超时' : errorText(err) }
      } finally {
        limit.clear()
        queue.lastSentAt = api.clock.now()
      }
      if (ret === null || ret === 0) return { kind: 'ok' }
      if (ret === ILINK_STALE_TOKEN) {
        this.deps.stale()
        return { kind: 'failed', retry: true, reason: 'sendmessage 答 -14(会话超时)' }
      }
      if (ret !== ILINK_RATE_LIMITED) return { kind: 'failed', retry: false, reason: `sendmessage 答 ret=${ret}` }
      if (attempt === WECHAT_SEND_ATTEMPTS) break
      api.log.warn('wechat send rate limited, retrying', { attempt, delayMs: WECHAT_RATE_LIMIT_BACKOFF_MS * attempt })
      await pause(api.clock, WECHAT_RATE_LIMIT_BACKOFF_MS * attempt, queue.signal)
    }
    return { kind: 'failed', retry: true, reason: `sendmessage 连着 ${WECHAT_SEND_ATTEMPTS} 次答 ret=${ILINK_RATE_LIMITED}(限流)` }
  }

  private async waitGap(queue: PeerQueue): Promise<void> {
    if (queue.lastSentAt === null) return
    const wait = queue.lastSentAt + WECHAT_SEND_GAP_MS - this.deps.api.clock.now()
    if (wait > 0) await pause(this.deps.api.clock, wait, queue.signal)
  }
}

function retryable(err: unknown): boolean {
  return !(err instanceof IlinkHttpError) || err.status >= 500 || err.status === 429
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
