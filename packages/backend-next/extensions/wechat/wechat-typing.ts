import type { ExtensionApi } from '@onething/backend-next/extension'
import { ILINK_TYPING_OFF, ILINK_TYPING_ON, fetchTypingTicket, postTyping, type IlinkTyping } from './wechat-ilink.js'
import type { WechatLogin } from './wechat-outbox.js'
import type { WechatState } from './wechat-state.js'
import { deadline, pause } from './wechat-wait.js'

export const WECHAT_TYPING_REPEAT_MS = 5_000
export const WECHAT_TYPING_RETRY_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000

export interface WechatTypingDeps {
  readonly api: ExtensionApi
  readonly state: WechatState
  readonly login: () => Promise<WechatLogin | null>
  readonly pausedUntil: () => number | null
}

export class WechatTyping {
  private readonly tickets = new Map<string, string>()
  private readonly peers = new Map<string, AbortController>()
  private readonly closing = new AbortController()
  private readonly loops = new Map<string, Promise<void>>()

  constructor(private readonly deps: WechatTypingDeps) {}

  show(peerId: string, on: boolean): void {
    const showing = this.peers.get(peerId)
    if (!on) {
      this.peers.delete(peerId)
      showing?.abort()
      return
    }
    if (showing !== undefined || this.closing.signal.aborted) return
    const stopped = new AbortController()
    this.loops.set(peerId, (this.loops.get(peerId) ?? Promise.resolve()).then(() => this.repeat(peerId, stopped.signal))
      .catch((err: unknown) => { this.deps.api.log.warn('wechat typing loop crashed', { err }) }))
    this.peers.set(peerId, stopped)
  }

  forget(): void {
    for (const peerId of [...this.peers.keys()]) this.show(peerId, false)
    this.tickets.clear()
  }

  async close(): Promise<void> {
    this.closing.abort()
    this.forget()
    await Promise.all(this.loops.values())
  }

  private async repeat(peerId: string, stopped: AbortSignal): Promise<void> {
    let shown = false
    while (!stopped.aborted) {
      const ok = await this.post(peerId, ILINK_TYPING_ON)
      shown ||= ok
      await pause(this.deps.api.clock, ok ? WECHAT_TYPING_REPEAT_MS : WECHAT_TYPING_RETRY_MS, stopped)
    }
    if (shown) await this.post(peerId, ILINK_TYPING_OFF)
  }

  private async post(peerId: string, status: IlinkTyping): Promise<boolean> {
    const { api, state } = this.deps
    const contact = state.contact(peerId)
    if (contact === null || this.deps.pausedUntil() !== null) return false
    const limit = deadline(api.clock, REQUEST_TIMEOUT_MS, this.closing.signal)
    try {
      const login = await this.deps.login()
      if (login === null) return false
      const ticket = this.tickets.get(peerId) ?? await fetchTypingTicket(login.base, login.botToken, { to: peerId, contextToken: contact.contextToken }, limit.signal)
      if (ticket === null) return false
      this.tickets.set(peerId, ticket)
      const { ret } = await postTyping(login.base, login.botToken, { to: peerId, ticket, status }, limit.signal)
      if (ret === null || ret === 0) return true
      this.tickets.delete(peerId)
      api.log.info('wechat typing refused', { ret })
      return false
    } catch (err) {
      if (!this.closing.signal.aborted) api.log.info('wechat typing not shown', { err: err instanceof Error ? err.name : typeof err })
      return false
    } finally {
      limit.clear()
    }
  }
}
