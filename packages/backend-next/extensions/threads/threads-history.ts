import type { FoldedAssistantMessage, FoldedPart, FoldedUserMessage } from '@onething/contract/session-fold'
import type { ToolResult } from '@onething/contract/session-records'
import { blobPlaceholder, clipChars, contentText, formatLocalTime, type SessionTurn } from '@onething/contract/session-turns'

export const THREAD_READ_BUDGET_BYTES = 24 * 1024

const PREVIEW_CHARS = 200

type ToolPart = Extract<FoldedPart, { readonly kind: 'tool' }>

export interface ReadInput {
  readonly label: string
  readonly sessionId: string
  readonly turns: readonly SessionTurn[]
  readonly start: number
}

export function renderRead(input: ReadInput): string {
  const { turns, start } = input
  if (turns.length === 0) return `${input.label}(会话 ${input.sessionId})还没有可读的轮。`
  const blocks: string[] = []
  let used = 0
  for (let i = start; i < turns.length; i++) {
    const block = renderTurnBlock(turns[i])
    const bytes = Buffer.byteLength(block, 'utf8')
    if (used + bytes <= THREAD_READ_BUDGET_BYTES) {
      blocks.push(block)
      used += bytes
      continue
    }
    if (blocks.length === 0) blocks.push(`${clipBytes(block, THREAD_READ_BUDGET_BYTES)}\n[这一轮共 ${bytes} 字节,太长,只给了前 ${THREAD_READ_BUDGET_BYTES / 1024}KB]`)
    break
  }
  const next = start + blocks.length
  const range = blocks.length === 1 ? `第 ${start + 1} 轮` : `第 ${start + 1}–${next} 轮`
  const lines = [`${input.label}(会话 ${input.sessionId})共 ${turns.length} 轮,这里是${range}:`, '', blocks.join('\n\n')]
  if (next < turns.length) lines.push('', `[到这里约 ${THREAD_READ_BUDGET_BYTES / 1024}KB,后面的没给]`)
  return lines.join('\n')
}

function renderTurnBlock(turn: SessionTurn): string {
  const lines = turn.user === null ? [] : userLines(turn.user)
  for (const assistant of turn.assistants) lines.push(...assistantLines(assistant))
  return [`[${formatLocalTime(turn.time)}] ${turn.id}`, ...lines].join('\n')
}

function userLines(user: FoldedUserMessage): string[] {
  const speaker = user.source === 'user' ? '用户' : `用户(${user.source})`
  return [...spoken(speaker, contentText(user.content)), ...user.attachments.map((attachment) => `[附件 ${attachment.name}]`)]
}

function assistantLines(message: FoldedAssistantMessage): string[] {
  const lines = message.parts.flatMap(partLines)
  const ending = endingOf(message)
  return ending === null ? lines : [...lines, ending]
}

function partLines(part: FoldedPart): string[] {
  if (part.kind === 'tool') return [`[调用 ${part.toolId} ${clipChars(JSON.stringify(part.args ?? {}), PREVIEW_CHARS)}]`, toolResultLine(part)]
  if (part.kind === 'image') return ['[图片]']
  return part.kind === 'text' ? spoken('助手', contentText(part.content)) : []
}

function toolResultLine(part: ToolPart): string {
  if (part.result === undefined) return '[结果] (还没有结果)'
  return `${part.ok === false ? '[出错]' : '[结果]'} ${resultPreview(part.result)}`
}

function resultPreview(result: ToolResult): string {
  if ('ref' in result) return blobPlaceholder(result.ref.bytes)
  return typeof result.text === 'string' ? clipChars(oneLine(result.text), PREVIEW_CHARS) : blobPlaceholder(result.text.ref.bytes)
}

function endingOf(message: FoldedAssistantMessage): string | null {
  if (message.status === 'streaming') return '(这一轮还在跑)'
  if (message.status === 'failed') return `(失败: ${message.error?.message ?? '没有原因'})`
  if (message.status === 'aborted') return '(被中止)'
  if (message.status === 'rejected') return `(被拒: ${message.rejectedReason ?? '没有原因'})`
  return null
}

function spoken(speaker: string, text: string): string[] {
  const [first, ...rest] = text.split('\n')
  return [`${speaker}: ${first}`, ...rest]
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function clipBytes(text: string, bytes: number): string {
  return Buffer.from(text, 'utf8').subarray(0, bytes).toString('utf8').replace(/�+$/, '')
}
