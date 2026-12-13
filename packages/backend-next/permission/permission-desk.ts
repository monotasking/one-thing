import { ContractError } from '@onething/contract/contract-define'
import type { PermissionDecision } from '@onething/contract/session-records'
import type { AskPolicy } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { CommandRuleBook, type CommandRules } from './permission-command-rules.js'
import type { PermissionSettingsAccess } from './permission-settings.js'
import type { PermissionMachine, PermissionTable } from './permission-table.js'
import { loadPermissionTable } from './permission-table-load.js'

export interface PermissionRequest {
  readonly sessionId: string
  readonly runId: string
  readonly requestId: string
  readonly toolCallId: string | null
  readonly title: string
  readonly effects: readonly string[]
  readonly alwaysLabel: string | null
}

export type PermissionAnsweredBy = 'user' | 'policy' | 'timeout' | 'aborted' | `ext:${string}`

export type PermissionReply = PermissionDecision | 'always'

export interface PermissionAnswer {
  readonly decision: PermissionDecision
  readonly by: PermissionAnsweredBy
  readonly always?: true
}

export interface PermissionOutcome {
  readonly decision: PermissionDecision
  readonly by: PermissionAnsweredBy | 'yolo'
  readonly always?: true
}

export interface PermissionRecorder {
  asked(request: PermissionRequest): Promise<void>
  answered(requestId: string, answer: PermissionAnswer): Promise<void>
  waived(request: PermissionRequest): Promise<void>
}

export interface PermissionFacts {
  readonly insideTable: boolean
  readonly yolo: boolean
}

export interface PermissionDeskOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly machine: PermissionMachine
  readonly settings: PermissionSettingsAccess
  readonly autoAllowEffects?: readonly string[]
  readonly readOnlyEffects?: readonly string[]
}

interface Pending {
  readonly request: PermissionRequest
  readonly settle: (answer: PermissionAnswer) => void
}

export class PermissionDesk {
  private readonly pendingBySession = new Map<string, Map<string, Pending>>()
  private readonly autoAllow: Set<string>
  private readonly readOnly: Set<string>
  private readonly commandRuleBook: CommandRuleBook

  constructor(private readonly options: PermissionDeskOptions) {
    this.autoAllow = new Set(options.autoAllowEffects ?? ['fs_read'])
    this.readOnly = new Set(options.readOnlyEffects ?? ['fs_read'])
    this.commandRuleBook = new CommandRuleBook(options.settings)
  }

  needsAsking(effects: readonly string[]): boolean {
    return effects.some((effect) => !this.autoAllow.has(effect))
  }

  isReadOnly(effects: readonly string[]): boolean {
    return effects.every((effect) => this.readOnly.has(effect))
  }

  tableFor(workdir: string | null, alwaysReadable: readonly string[] = []): Promise<PermissionTable> {
    return loadPermissionTable({ ...this.options.machine, workdir, alwaysReadable })
  }

  commandRulesFor(workdir: string | null): Promise<CommandRules> {
    return this.commandRuleBook.of(workdir)
  }

  async decide(request: PermissionRequest, facts: PermissionFacts, policy: AskPolicy, recorder: PermissionRecorder, signal: AbortSignal): Promise<PermissionOutcome> {
    if (signal.aborted) return { decision: 'deny', by: 'aborted' }
    if (facts.insideTable) return { decision: 'allow', by: 'policy' }
    if (facts.yolo) {
      await recorder.waived(request)
      return { decision: 'allow', by: 'yolo' }
    }
    return this.ask(request, policy, recorder, signal)
  }

  private async ask(request: PermissionRequest, policy: AskPolicy, recorder: PermissionRecorder, signal: AbortSignal): Promise<PermissionAnswer> {
    const outcome = await new Promise<PermissionAnswer>((resolve, reject) => {
      const onAbort = (): void => { settle({ decision: 'deny', by: 'aborted' }) }
      const withdraw = (): boolean => {
        const waiting = this.pendingBySession.get(request.sessionId)
        if (waiting?.get(request.requestId) !== pending) return false
        waiting.delete(request.requestId)
        if (waiting.size === 0) this.pendingBySession.delete(request.sessionId)
        signal.removeEventListener('abort', onAbort)
        return true
      }
      const settle = (answer: PermissionAnswer): void => { if (withdraw()) resolve(answer) }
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
    await recorder.answered(request.requestId, outcome)
    return outcome
  }

  respond(sessionId: string, requestId: string, reply: PermissionReply, by: 'user' | `ext:${string}` = 'user'): boolean {
    const pending = this.pendingBySession.get(sessionId)?.get(requestId)
    if (!pending) return false
    if (reply === 'always' && pending.request.alwaysLabel === null) throw new ContractError('ALWAYS_NOT_OFFERED', `授权请求 ${requestId} 的卡没有「以后不再问」这一项,只能答 allow 或 deny`)
    pending.settle(reply === 'always' ? { decision: 'allow', by, always: true } : { decision: reply, by })
    return true
  }

  pending(sessionId?: string): readonly PermissionRequest[] {
    const sessions = sessionId === undefined ? [...this.pendingBySession.values()] : [this.pendingBySession.get(sessionId) ?? new Map<string, Pending>()]
    return sessions.flatMap((waiting) => [...waiting.values()].map((p) => p.request))
  }
}
