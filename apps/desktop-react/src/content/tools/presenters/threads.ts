import type { ProjectedToolCall } from '../../model/segments'
import { defaultToolPresenter, type ToolPresenter } from '../presenter'
import { baseToolRow, partialArgString, truncate } from '../row'
import { argString, toolOutputText } from '../result'


export const THREAD_CARD_FACE = 'threads'

const OPEN = 'thread_open'
const SEND = 'thread_send'

const toolOf = (call: ProjectedToolCall) => call.toolName || call.toolId

export interface ThreadMention {
  readonly kind: 'open' | 'send'
  readonly id: string | null
  readonly ordinal: number | null
  readonly title: string | null
}

const OPENED_ID = /会话 id\s*([^\s;;,,。]+)/
const OPENED_ORDINAL = /线程\s*T(\d+)/
const ORDINAL_REF = /^\s*T(\d+)\s*$/i

export function isThreadCall(call: ProjectedToolCall): boolean {
  const tool = toolOf(call)
  return tool === OPEN || tool === SEND
}

export function threadMentionOf(call: ProjectedToolCall): ThreadMention | null {
  const tool = toolOf(call)
  if (tool === OPEN) {
    const output = call.status === 'completed' ? toolOutputText(call) ?? '' : ''
    const ordinal = OPENED_ORDINAL.exec(output)?.[1]
    return {
      kind: 'open',
      id: OPENED_ID.exec(output)?.[1] ?? null,
      ordinal: ordinal ? Number(ordinal) : null,
      title: argString(call, 'title') ?? partialArgString(call, 'title') ?? null,
    }
  }
  if (tool === SEND) {
    const ref = argString(call, 'thread') ?? partialArgString(call, 'thread')
    if (!ref) return { kind: 'send', id: null, ordinal: null, title: null }
    const ordinal = ORDINAL_REF.exec(ref)?.[1]
    return ordinal
      ? { kind: 'send', id: null, ordinal: Number(ordinal), title: null }
      : { kind: 'send', id: ref.trim(), ordinal: null, title: null }
  }
  return null
}

export const threadsPresenter: ToolPresenter = {
  match: isThreadCall,
  face: THREAD_CARD_FACE,
  row: (call) => {
    if (toolOf(call) === OPEN) {
      const title = argString(call, 'title')
      return baseToolRow(call, {
        icon: 'GitBranch',
        workingLabel: { key: 'chat.tool.working.thread' },
        workingCountLabel: { key: 'chat.tool.count.thread' },
        workingSummaryLabel: { one: 'chat.tool.summary.thread.one', many: 'chat.tool.summary.thread.many' },
        ...(title ? { name: title, title } : {}),
      })
    }
    const thread = argString(call, 'thread')
    const text = argString(call, 'text')
    return baseToolRow(call, {
      icon: 'GitBranch',
      workingLabel: { key: 'chat.tool.working.thread' },
      workingCountLabel: { key: 'chat.tool.count.thread' },
      workingSummaryLabel: { one: 'chat.tool.summary.thread.one', many: 'chat.tool.summary.thread.many' },
      ...(thread ? { name: thread } : {}),
      ...(text ? { summary: truncate(text.replace(/\s*\n\s*/g, ' '), 72) } : {}),
    })
  },
  partial: (call) => {
    if (toolOf(call) === OPEN) {
      const title = partialArgString(call, 'title')
      return title ? { name: title } : {}
    }
    const thread = partialArgString(call, 'thread')
    return thread ? { name: thread } : {}
  },
  detail: (call) => defaultToolPresenter.detail(call),
}
