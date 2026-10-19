import type { PermissionDecision } from '@onething/contract/session-records'
import type { AskPolicy } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'

export interface PermissionRequest {
  readonly sessionId: string
  readonly runId: string
  readonly requestId: string
  readonly toolCallId: string | null
  readonly title: string
  readonly effects: readonly string[]
}

export type PermissionAnsweredBy = 'user' | 'policy' | 'timeout' | 'aborted' | `ext:${string}`

export interface PermissionOutcome {
  readonly decision: PermissionDecision
  readonly by: PermissionAnsweredBy
}

export interface PermissionRecorder {
  asked(request: PermissionRequest): Promise<void>
  answered(requestId: string, decision: PermissionDecision, by: PermissionAnsweredBy): Promise<void>
}

export interface PermissionDeskOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly autoAllowEffects?: readonly string[]
  readonly readOnlyEffects?: readonly string[]
}

interface Pending {
  readonly request: PermissionRequest
  readonly settle: (outcome: PermissionOutcome) => void
}

export class PermissionDesk {
  private readonly pendingByRequestId = new Map<string, Pending>()
  private readonly autoAllow: Set<string>
  private readonly readOnly: Set<string>

  constructor(private readonly options: PermissionDeskOptions) {
    this.autoAllow = new Set(options.autoAllowEffects ?? ['fs_read'])
    this.readOnly = new Set(options.readOnlyEffects ?? ['fs_read'])
  }

  needsAsking(effects: readonly string[]): boolean {
    return effects.some((effect) => !this.autoAllow.has(effect))
  }

  isReadOnly(effects: readonly string[]): boolean {
    return effects.every((effect) => this.readOnly.has(effect))
  }

  async ask(request: PermissionRequest, policy: AskPolicy, recorder: PermissionRecorder, signal: AbortSignal): Promise<PermissionOutcome> {
    if (!this.needsAsking(request.effects)) return { decision: 'allow', by: 'policy' }
    if (signal.aborted) return { decision: 'deny', by: 'aborted' }
    const outcome = await new Promise<PermissionOutcome>((resolve, reject) => {
      const onAbort = (): void => { settle({ decision: 'deny', by: 'aborted' }) }
      const withdraw = (): boolean => {
        if (this.pendingByRequestId.get(request.requestId) !== pending) return false
        this.pendingByRequestId.delete(request.requestId)
        signal.removeEventListener('abort', onAbort)
        return true
      }
      const settle = (answer: PermissionOutcome): void => { if (withdraw()) resolve(answer) }
      const pending: Pending = { request, settle }
      this.pendingByRequestId.set(request.requestId, pending)
      signal.addEventListener('abort', onAbort, { once: true })
      recorder.asked(request).then(() => {
        if (policy.wait === 'forever') return
        this.options.clock.setTimeout(() => { settle({ decision: 'deny', by: 'timeout' }) }, policy.wait)
      }, (err: unknown) => {
        if (withdraw()) reject(err)
      })
    })
    await recorder.answered(request.requestId, outcome.decision, outcome.by)
    return outcome
  }

  respond(requestId: string, decision: PermissionDecision, by: 'user' | `ext:${string}` = 'user'): boolean {
    const pending = this.pendingByRequestId.get(requestId)
    if (!pending) return false
    pending.settle({ decision, by })
    return true
  }

  pending(sessionId?: string): readonly PermissionRequest[] {
    return [...this.pendingByRequestId.values()].map((p) => p.request).filter((r) => sessionId === undefined || r.sessionId === sessionId)
  }
}
