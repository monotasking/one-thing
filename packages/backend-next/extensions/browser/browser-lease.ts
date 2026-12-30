import type { ExtensionApi } from '@onething/backend-next/extension'

type Clock = ExtensionApi['clock']

export const BROWSER_LEASE_IDLE_MS = 60_000

export class BrowserBusyError extends Error {
  override readonly name = 'BrowserBusyError'

  constructor(readonly holder: string) {
    super(`agent 浏览器正被会话 ${holder} 操作着;等它这一轮结束(或空闲 60 秒)再点击、输入`)
  }
}

/**
 * 一次只许一个会话在 agent 浏览器里点击、输入(读不占)。照 computer 扩展的租约:
 * 那一轮结束或被中止时还,空闲 60 秒也还;第二个会话来要时报错并说明是谁占着。
 */
export class BrowserLease {
  private holder: string | null = null
  private cancelIdle: (() => void) | null = null

  constructor(private readonly clock: Clock, private readonly idleMs = BROWSER_LEASE_IDLE_MS) {}

  current(): string | null {
    return this.holder
  }

  take(sessionId: string): void {
    if (this.holder !== null && this.holder !== sessionId) throw new BrowserBusyError(this.holder)
    this.holder = sessionId
    this.cancelIdle?.()
    this.cancelIdle = this.clock.setTimeout(() => { this.release(sessionId) }, this.idleMs)
  }

  release(sessionId: string): void {
    if (this.holder !== sessionId) return
    this.holder = null
    this.cancelIdle?.()
    this.cancelIdle = null
  }

  dispose(): void {
    this.cancelIdle?.()
    this.cancelIdle = null
    this.holder = null
  }
}
