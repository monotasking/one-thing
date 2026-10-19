import type { ExtensionApi } from '@onething/backend-next/extension'
import { fetchUpdates, isFailure, isStale, type IlinkMessage } from './wechat-ilink.js'
import type { WechatLogin } from './wechat-outbox.js'
import type { WechatState } from './wechat-state.js'
import { deadline, pause } from './wechat-wait.js'

export const WECHAT_POLL_TIMEOUT_MS = 40_000
export const WECHAT_POLL_RETRY_MS = 3_000
export const WECHAT_POLL_RETRY_CAP_MS = 30_000
const LONG_POLL_SLACK_MS = 5_000

export interface WechatPollerDeps {
  readonly api: ExtensionApi
  readonly state: WechatState
  readonly login: WechatLogin
  readonly batch: (messages: readonly IlinkMessage[]) => Promise<void>
  readonly stale: () => void
  readonly pausedUntil: () => number | null
  readonly healthy: () => void
  readonly failed: (reason: string) => void
}

export class WechatPoller {
  private readonly controller = new AbortController()
  private loop: Promise<void> = Promise.resolve()
  private live = true

  private constructor(private readonly deps: WechatPollerDeps) {}

  static start(deps: WechatPollerDeps): WechatPoller {
    const poller = new WechatPoller(deps)
    poller.loop = poller.run().catch((err: unknown) => {
      deps.api.log.warn('wechat poll loop crashed', { err })
      deps.failed('收消息的循环出错停了,关掉再打开 wechat.enabled 重试')
    }).finally(() => { poller.live = false })
    return poller
  }

  running(): boolean {
    return this.live && !this.controller.signal.aborted
  }

  async stop(): Promise<void> {
    this.controller.abort()
    await this.loop
  }

  private async run(): Promise<void> {
    const { api, state, login } = this.deps
    const { signal } = this.controller
    let timeoutMs = WECHAT_POLL_TIMEOUT_MS
    let failures = 0
    while (!signal.aborted) {
      const pausedUntil = this.deps.pausedUntil()
      if (pausedUntil !== null) {
        await pause(api.clock, Math.max(1, pausedUntil - api.clock.now()), signal)
        continue
      }
      const limit = deadline(api.clock, timeoutMs, signal)
      let updates: Awaited<ReturnType<typeof fetchUpdates>>
      try {
        updates = await fetchUpdates(login.base, login.botToken, state.cursor(), limit.signal)
      } catch (err) {
        if (signal.aborted) return
        if (limit.timedOut()) continue
        failures += 1
        await this.retryAfter(failures, `getupdates 没成:${err instanceof Error ? err.message : String(err)}`)
        continue
      } finally {
        limit.clear()
      }
      if (signal.aborted) return
      if (updates.longPollMs !== null && updates.longPollMs > 0) timeoutMs = updates.longPollMs + LONG_POLL_SLACK_MS
      if (isStale(updates)) {
        this.deps.stale()
        failures = 0
        continue
      }
      if (isFailure(updates)) {
        failures += 1
        await this.retryAfter(failures, `getupdates 答 ret=${updates.ret ?? ''} errcode=${updates.errcode ?? ''}`)
        continue
      }
      if (updates.messages.length > 0) {
        try {
          await this.deps.batch(updates.messages)
        } catch (err) {
          failures += 1
          await this.retryAfter(failures, `收到的消息没记下来:${err instanceof Error ? err.message : String(err)}`)
          continue
        }
      }
      failures = 0
      this.deps.healthy()
      if (updates.cursor !== null && updates.cursor !== state.cursor()) await state.setCursor(updates.cursor)
    }
  }

  private async retryAfter(failures: number, reason: string): Promise<void> {
    const delayMs = Math.min(WECHAT_POLL_RETRY_MS * failures, WECHAT_POLL_RETRY_CAP_MS)
    this.deps.api.log.warn('wechat poll failed, retrying', { failures, delayMs })
    this.deps.failed(reason)
    await pause(this.deps.api.clock, delayMs, this.controller.signal)
  }
}
