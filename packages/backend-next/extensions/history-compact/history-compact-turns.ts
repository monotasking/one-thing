import type { ModelMessage } from '@onething/contract/stages'

export const KEEP_LAST_TURNS = 4

export const attachmentLabel = (name: string): string => `[附件 ${name}]`

export function messageText(message: ModelMessage): string {
  return message.content.map((part) => {
    if (part.kind === 'text') return part.text
    if (part.kind === 'tool_use') return `[调用 ${part.name} ${JSON.stringify(part.input ?? {})}]`
    if (part.kind === 'tool_result') return `[${part.isError ? '工具出错' : '工具结果'} ${part.toolUseId}]\n${part.content}`
    if (part.kind === 'reasoning') return ''
    if (part.kind === 'document' || (part.kind === 'image' && 'data' in part)) return attachmentLabel(part.name)
    return JSON.stringify(part)
  }).filter((s) => s.length > 0).join('\n')
}

export const isSummary = (message: ModelMessage): boolean => message.role === 'user' && message.id.startsWith('compacted@')

export const compactedMessage = (summary: string): ModelMessage => ({ id: 'compacted@next', role: 'user', content: [{ kind: 'text', text: `[此前对话的摘要]\n${summary}` }] })

export interface Turn {
  readonly messages: readonly ModelMessage[]
  readonly throughMessageId: string
}

export function splitTurns(messages: readonly ModelMessage[]): { readonly lead: readonly ModelMessage[]; readonly turns: readonly Turn[] } {
  const lead: ModelMessage[] = []
  const turns: Array<{ messages: ModelMessage[]; throughMessageId: string }> = []
  let pendingSystem: ModelMessage[] = []
  for (const message of messages) {
    if (message.role === 'system') { pendingSystem.push(message); continue }
    if (isSummary(message)) { lead.push(message); continue }
    if (message.role === 'user') {
      turns.push({ messages: [...pendingSystem, message], throughMessageId: message.id })
      pendingSystem = []
      continue
    }
    const current = turns[turns.length - 1]
    if (current === undefined) { lead.push(...pendingSystem, message); pendingSystem = []; continue }
    current.messages.push(...pendingSystem, message)
    current.throughMessageId = message.id
    pendingSystem = []
  }
  if (turns.length > 0) turns[turns.length - 1].messages.push(...pendingSystem)
  return { lead, turns }
}

export function rollableCount(turns: readonly Turn[], threshold: number): number {
  const count = turns.length - KEEP_LAST_TURNS
  if (count < 1) throw new Error(`压缩失败:最近 ${turns.length} 轮本身就超出模型窗口的 ${Math.round(threshold * 100)}%,压不下去,请新开会话`)
  return count
}

export function rollOut(turns: readonly Turn[], count: number): { readonly rolled: readonly Turn[]; readonly kept: readonly Turn[]; readonly throughMessageId: string } {
  return { rolled: turns.slice(0, count), kept: turns.slice(count), throughMessageId: turns[count - 1].throughMessageId }
}
