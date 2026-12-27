import type { ExtensionApi } from '@onething/backend-next/extension'

type Clock = ExtensionApi['clock']

export const COMPUTER_LEASE_IDLE_MS = 60_000

export class ComputerBusyError extends Error {
  override readonly name = 'ComputerBusyError'

  constructor(readonly holder: string) {
    super(`电脑正被会话 ${holder} 操控着;等它结束,或在那个会话里停下来`)
  }
}

export interface ComputerLeaseHolder {
  readonly sessionId: string
  readonly app: string | null
  readonly since: number
}

/**
 * 一次只许一个会话操控电脑。租约在那一轮结束、被中止时还,空闲 60 秒也还;
 * 第二个会话来要时报错并说明是谁占着。
 */
export class ComputerLease {
  private holder: ComputerLeaseHolder | null = null
  private cancelIdle: (() => void) | null = null

  constructor(private readonly clock: Clock, private readonly onChange: () => void, private readonly idleMs = COMPUTER_LEASE_IDLE_MS) {}

  current(): ComputerLeaseHolder | null {
    return this.holder
  }

  take(sessionId: string, app: string | null): void {
    if (this.holder !== null && this.holder.sessionId !== sessionId) throw new ComputerBusyError(this.holder.sessionId)
    const changed = this.holder?.app !== app || this.holder.sessionId !== sessionId
    this.holder = { sessionId, app, since: this.holder?.sessionId === sessionId ? this.holder.since : this.clock.now() }
    this.armIdle()
    if (changed) this.onChange()
  }

  release(sessionId: string): void {
    if (this.holder?.sessionId !== sessionId) return
    this.holder = null
    this.cancelIdle?.()
    this.cancelIdle = null
    this.onChange()
  }

  private armIdle(): void {
    this.cancelIdle?.()
    const sessionId = this.holder?.sessionId
    if (sessionId === undefined) return
    this.cancelIdle = this.clock.setTimeout(() => { this.release(sessionId) }, this.idleMs)
  }
}
