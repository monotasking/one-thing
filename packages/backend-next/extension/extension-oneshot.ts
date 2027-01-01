import type { FoldedMessage } from '@onething/contract/session-fold'
import type { RunOutcome, SealedSessionRecord, SessionOrigin, Usage } from '@onething/contract/session-records'

/**
 * 不带会话跑一轮 loop 的输入 / 输出（`api.sessions.runOneShot`）。
 *
 * 形状放在 extension 这一层，是因为它属于扩展 API 的契约；实现住在
 * `session/session-oneshot.ts`。扩展只递「问什么、用哪些工具、跑哪个模型」，
 * 不接触账本、会话 id、blob 目录。
 */
export interface OneShotInput {
  readonly spaceId: string
  readonly system: string
  readonly user: string
  /** 这一轮只许用这些工具；空 = 不给工具。 */
  readonly tools: readonly string[]
  readonly providerId?: string
  readonly modelId?: string
  readonly source?: `ext:${string}`
  readonly signal?: AbortSignal
  /**
   * 这一轮的来处(工具里的 `ctx.origin`)。扩展不填:`api.sessions.runOneShot` 在一次工具调用里被叫时,
   * 照那次调用的来处填(深搜替哪条会话在研究),扩展自己给的会被换掉;不在工具调用里 = 这一轮自己就是来处。
   */
  readonly origin?: SessionOrigin
}

export interface OneShotResult {
  readonly runId: string
  readonly outcome: RunOutcome
  readonly text: string
  /** 折出来的消息（与真会话同一份 `FoldedSession.messages`，供扩展取证）。 */
  readonly messages: readonly FoldedMessage[]
  /** 这次 run 的内存账本（不落盘；排查用）。 */
  readonly records: readonly SealedSessionRecord[]
  readonly usage: Usage
  readonly requests: number
}
