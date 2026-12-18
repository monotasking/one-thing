import { branchTimeline } from '@onething/contract/session-branch'
import type { FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { entryLines, formatLocalTime, runEnding, turnsOf, type SessionTurn } from '@onething/contract/session-turns'

export const THREAD_READ_TOOL = 'thread_read'
export const THREAD_READ_BUDGET_BYTES = 24 * 1024

export interface ReadInput {
  readonly label: string
  readonly sessionId: string
  readonly thread: string
  readonly turns: readonly SessionTurn[]
  readonly start: number
  readonly count: number
}

export function historyTurns(fold: FoldedSession, callerRunId: string): SessionTurn[] {
  return turnsOf(branchTimeline(fold, ROOT_BRANCH_ID)).filter((turn) => turn.run?.id !== callerRunId)
}

export function renderRead(input: ReadInput): string {
  const { turns, start } = input
  if (turns.length === 0) return `${input.label}(会话 ${input.sessionId})还没有可读的轮。`
  const end = Math.min(turns.length, start + input.count)
  const blocks: string[] = []
  let used = 0
  let stoppedByBudget = false
  for (let i = start; i < end; i++) {
    const block = renderTurnBlock(turns[i])
    const bytes = Buffer.byteLength(block, 'utf8')
    if (used + bytes <= THREAD_READ_BUDGET_BYTES) {
      blocks.push(block)
      used += bytes
      continue
    }
    if (blocks.length === 0) blocks.push(`${clipBytes(block, THREAD_READ_BUDGET_BYTES)}\n[这一轮共 ${bytes} 字节,太长,只给了前 ${THREAD_READ_BUDGET_BYTES / 1024}KB]`)
    stoppedByBudget = true
    break
  }
  const next = start + blocks.length
  const range = blocks.length === 1 ? `第 ${start + 1} 轮` : `第 ${start + 1}–${next} 轮`
  const lines = [`${input.label}(会话 ${input.sessionId})共 ${turns.length} 轮,这里是${range}:`, '', blocks.join('\n\n')]
  if (next < turns.length) {
    const resume = JSON.stringify({ thread: input.thread, fromMessageId: turns[next].id })
    const why = stoppedByBudget ? `到这里约 ${THREAD_READ_BUDGET_BYTES / 1024}KB,后面的没给` : `后面还有 ${turns.length - next} 轮`
    lines.push('', `[${why};从消息 ${turns[next].id} 起用 ${THREAD_READ_TOOL} 继续:${THREAD_READ_TOOL} ${resume}]`)
  }
  return lines.join('\n')
}

function renderTurnBlock(turn: SessionTurn): string {
  const ending = turn.run === null ? null : runEnding(turn.run)
  return [`[${formatLocalTime(turn.time)}] ${turn.id}`, ...turn.entries.flatMap(entryLines), ...(ending === null ? [] : [ending])].join('\n')
}

function clipBytes(text: string, bytes: number): string {
  return Buffer.from(text, 'utf8').subarray(0, bytes).toString('utf8').replace(/�+$/, '')
}
