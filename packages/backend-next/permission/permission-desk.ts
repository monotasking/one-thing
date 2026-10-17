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

export type PermissionAnsweredBy = 'user' | 'policy' | 'timeout'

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
}

interface Pending {
  readonly request: PermissionRequest
  readonly resolve: (outcome: PermissionOutcome) => void
}

export class PermissionDesk {
  private readonly pendingByRequestId = new Map<string, Pending>()
  private readonly autoAllow: Set<string>

  constructor(private readonly options: PermissionDeskOptions) {
    this.autoAllow = new Set(options.autoAllowEffects ?? ['fs_read'])
  }

  needsAsking(effects: readonly string[]): boolean {
    return effects.some((effect) => !this.autoAllow.has(effect))
  }

  async ask(request: PermissionRequest, policy: AskPolicy, recorder: PermissionRecorder): Promise<PermissionOutcome> {
    if (!this.needsAsking(request.effects)) return { decision: 'allow', by: 'policy' }
    const outcome = await new Promise<PermissionOutcome>((resolve, reject) => {
      const pending: Pending = { request, resolve }
      this.pendingByRequestId.set(request.requestId, pending)
      recorder.asked(request).then(() => {
        if (policy.wait === 'forever') return
        this.options.clock.setTimeout(() => {
          if (this.pendingByRequestId.get(request.requestId) !== pending) return
          this.pendingByRequestId.delete(request.requestId)
          resolve({ decision: 'deny', by: 'timeout' })
        }, policy.wait)
      }, (err: unknown) => {
        this.pendingByRequestId.delete(request.requestId)
        reject(err)
      })
    })
    await recorder.answered(request.requestId, outcome.decision, outcome.by)
    return outcome
  }

  respond(requestId: string, decision: PermissionDecision): boolean {
    const pending = this.pendingByRequestId.get(requestId)
    if (!pending) return false
    this.pendingByRequestId.delete(requestId)
    pending.resolve({ decision, by: 'user' })
    return true
  }

  pending(sessionId?: string): readonly PermissionRequest[] {
    return [...this.pendingByRequestId.values()].map((p) => p.request).filter((r) => sessionId === undefined || r.sessionId === sessionId)
  }
}
