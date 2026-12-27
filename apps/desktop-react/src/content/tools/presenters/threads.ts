import type { ProjectedToolCall } from '../../model/segments'
import { defaultToolPresenter, type ToolPresenter } from '../presenter'
import { baseToolRow, partialArgString, truncate } from '../row'
import { argString, toolOutputText } from '../result'


const OPEN = 'thread_open'
const WRITE = 'write'

const toolOf = (call: ProjectedToolCall) => call.toolName || call.toolId

export interface ThreadMention {
  readonly kind: 'open' | 'send'
  readonly id: string | null
  readonly ordinal: number | null
  readonly title: string | null
}

const OPENED_ID = /会话 id\s*([^\s;;,,。()()]+)/
const SENT_FROM = /^\[#(T\d+)(?=[「 ])/
const NOT_OPENED = /[,,]\s*线程没开[\s\S]*$/
const OPENED_ORDINAL = /线程\s*#?T(\d+)/
const THREAD_NAME = /^\s*#T(\d+)\s*$/

function writtenThread(call: ProjectedToolCall): string | null {
  if (toolOf(call) !== WRITE) return null
  const path = argString(call, 'path') ?? partialArgString(call, 'path')
  return path !== undefined && THREAD_NAME.test(path) ? path.trim() : null
}

export function isThreadCall(call: ProjectedToolCall): boolean {
  return toolOf(call) === OPEN || writtenThread(call) !== null
}

export function threadMentionOf(call: ProjectedToolCall): ThreadMention | null {
  const tool = toolOf(call)
  if (tool === OPEN) {
    const output = (call.status === 'completed' ? toolOutputText(call) : call.error) ?? ''
    const ordinal = OPENED_ORDINAL.exec(output)?.[1]
    return {
      kind: 'open',
      id: OPENED_ID.exec(output)?.[1] ?? null,
      ordinal: ordinal ? Number(ordinal) : null,
      title: argString(call, 'title') ?? partialArgString(call, 'title') ?? null,
    }
  }
  const name = writtenThread(call)
  if (name === null) return null
  const ordinal = THREAD_NAME.exec(name)?.[1]
  return { kind: 'send', id: null, ordinal: ordinal ? Number(ordinal) : null, title: null }
}

export function threadRefKeyOf(call: ProjectedToolCall): string | null {
  const mention = threadMentionOf(call)
  if (mention?.kind !== 'open') return null
  if (mention.ordinal !== null) return `T${mention.ordinal}`
  if (mention.id !== null) return mention.id
  return call.status === 'completed' ? null : `call:${call.id}`
}

export function threadRefKeyOfSent(text: string): string | null {
  return SENT_FROM.exec(text)?.[1] ?? null
}

export function threadModelOf(call: ProjectedToolCall): string | null {
  return argString(call, 'model') ?? partialArgString(call, 'model') ?? null
}

export function notOpenedReason(call: ProjectedToolCall): string | null {
  return call.error?.trim().split('\n')[0].replace(NOT_OPENED, '').trim() || null
}

export const threadsPresenter: ToolPresenter = {
  match: isThreadCall,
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
    const thread = writtenThread(call)
    const text = argString(call, 'content')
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
    const thread = writtenThread(call)
    return thread ? { name: thread } : {}
  },
  detail: (call) => defaultToolPresenter.detail(call),
}
