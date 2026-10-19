import type { ExtensionApi } from '@onething/backend-next/extension'
import { ILINK_RATE_LIMITED, postText } from './wechat-ilink.js'
import type { WechatState } from './wechat-state.js'
import { deadline, pause } from './wechat-wait.js'

export const WECHAT_SEGMENT_CHARS = 2000
export const WECHAT_SEND_GAP_MS = 1_000
export const WECHAT_RATE_LIMIT_BACKOFF_MS = 3_000
export const WECHAT_SEND_ATTEMPTS = 4
const SEND_TIMEOUT_MS = 30_000
const SOFT_CUT_RATIO = 0.5
const SENTENCE_END = /[。.!！?？]/

export interface WechatLogin {
  readonly botToken: string
  readonly base: string
}

export interface WechatOutboxDeps {
  readonly api: ExtensionApi
  readonly state: WechatState
  readonly login: () => Promise<WechatLogin | null>
  readonly failed: (reason: string) => void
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

export class WechatOutbox {
  private queue: Promise<void> = Promise.resolve()
  private lastSentAt: number | null = null
  private readonly controller = new AbortController()

  constructor(private readonly deps: WechatOutboxDeps) {}

  say(peerId: string, text: string): Promise<void> {
    const run = this.queue.then(() => this.deliver(peerId, text))
    this.queue = run.catch((err: unknown) => { this.deps.api.log.warn('wechat send crashed', { err }) })
    return this.queue
  }

  idle(): Promise<void> {
    return this.queue
  }

  async close(): Promise<void> {
    this.controller.abort()
    await this.queue
  }

  private async deliver(peerId: string, text: string): Promise<void> {
    if (this.controller.signal.aborted) return
    const login = await this.deps.login()
    if (login === null) {
      this.fail('没登录微信,这一轮的回复没发出去')
      return
    }
    const contact = this.deps.state.contact(peerId)
    if (contact === null) {
      this.fail('没有对方最近一条消息给的 context_token,这一轮的回复没发出去')
      return
    }
    const segments = splitText(text)
    for (const [index, segment] of segments.entries()) {
      const sent = await this.sendSegment(login, peerId, contact.contextToken, segment)
      if (!sent.ok) {
        this.fail(`回复的第 ${index + 1}/${segments.length} 段没发出去:${sent.reason}`)
        return
      }
    }
    this.deps.api.log.info('wechat reply sent', { segments: segments.length, chars: Array.from(text).length })
  }

  private async sendSegment(login: WechatLogin, peerId: string, contextToken: string, segment: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const { api } = this.deps
    for (let attempt = 1; attempt <= WECHAT_SEND_ATTEMPTS; attempt++) {
      await this.waitGap()
      if (this.controller.signal.aborted) return { ok: false, reason: '扩展停了' }
      const limit = deadline(api.clock, SEND_TIMEOUT_MS, this.controller.signal)
      let ret: number | null
      try {
        ret = (await postText(login.base, login.botToken, peerId, contextToken, segment, limit.signal)).ret
      } catch (err) {
        return { ok: false, reason: limit.timedOut() ? 'sendmessage 超时' : errorText(err) }
      } finally {
        limit.clear()
        this.lastSentAt = api.clock.now()
      }
      if (ret === null || ret === 0) return { ok: true }
      if (ret !== ILINK_RATE_LIMITED || attempt === WECHAT_SEND_ATTEMPTS) return { ok: false, reason: `sendmessage 答 ret=${ret}` }
      api.log.warn('wechat send rate limited, retrying', { attempt, delayMs: WECHAT_RATE_LIMIT_BACKOFF_MS * attempt })
      await pause(api.clock, WECHAT_RATE_LIMIT_BACKOFF_MS * attempt, this.controller.signal)
    }
    return { ok: false, reason: 'sendmessage 重试用完了' }
  }

  private async waitGap(): Promise<void> {
    if (this.lastSentAt === null) return
    const wait = this.lastSentAt + WECHAT_SEND_GAP_MS - this.deps.api.clock.now()
    if (wait > 0) await pause(this.deps.api.clock, wait, this.controller.signal)
  }

  private fail(reason: string): void {
    this.deps.api.log.warn('wechat reply not sent', { reason })
    this.deps.failed(reason)
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
