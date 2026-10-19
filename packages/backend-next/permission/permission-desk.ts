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
  private readonly pendingBySession = new Map<string, Map<string, Pending>>()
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
        const waiting = this.pendingBySession.get(request.sessionId)
        if (waiting?.get(request.requestId) !== pending) return false
        waiting.delete(request.requestId)
        if (waiting.size === 0) this.pendingBySession.delete(request.sessionId)
        signal.removeEventListener('abort', onAbort)
        return true
      }
      const settle = (answer: PermissionOutcome): void => { if (withdraw()) resolve(answer) }
      const pending: Pending = { request, settle }
      const waiting = this.pendingBySession.get(request.sessionId) ?? new Map<string, Pending>()
      if (waiting.has(request.requestId)) throw new Error(`会话 ${request.sessionId} 里已经有一条在等的授权请求 ${request.requestId}`)
      waiting.set(request.requestId, pending)
      this.pendingBySession.set(request.sessionId, waiting)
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

  respond(sessionId: string, requestId: string, decision: PermissionDecision, by: 'user' | `ext:${string}` = 'user'): boolean {
    const pending = this.pendingBySession.get(sessionId)?.get(requestId)
    if (!pending) return false
    pending.settle({ decision, by })
    return true
  }

  pending(sessionId?: string): readonly PermissionRequest[] {
    const sessions = sessionId === undefined ? [...this.pendingBySession.values()] : [this.pendingBySession.get(sessionId) ?? new Map<string, Pending>()]
    return sessions.flatMap((waiting) => [...waiting.values()].map((p) => p.request))
  }
}
