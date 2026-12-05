import type { ProjectedToolCall } from '../../model/segments'
import { defaultToolPresenter, type ToolPresenter } from '../presenter'
import { baseToolRow, partialArgString, truncate } from '../row'
import { argString, toolOutputText } from '../result'

/**
 * **项目主聊天里开线程 / 给线程发话的那两只工具**(10-25 方案一「开线程不跳转:主聊天里出现一块像工具调用那样的
 * 展示,状态实时变」;后端那一侧是 `packages/backend-next/extensions/threads/threads-tools.ts`)。
 *
 * 两件事分开:
 *  · **这一行**(`row`)照旧是呈现器表的产物 —— 没有卡面可画时(卡面没登记、新会话列表不在场)画成一行普通的工具,
 *    开线程是「标题」、发话是「T3 · 那句话」;
 *  · **这一族自带一张卡面**(`face`):项目视图登记的「开了线程」那张(`expose/components/ThreadToolCard.tsx`),
 *    一个线程一行、状态跟着看板走。它要知道「这次调用说的是哪个线程」,那一格事实在这里认(`threadMentionOf`)。
 */

/** 这一族自带的卡面叫什么(`tools/card-faces.ts` 的键)。 */
export const THREAD_CARD_FACE = 'threads'

const OPEN = 'thread_open'
const SEND = 'thread_send'

const toolOf = (call: ProjectedToolCall) => call.toolName || call.toolId

/**
 * 一次调用说的是哪个线程(一格事实,卡面拿它去看板里找那一行)。三种认法,一种比一种弱,一种都不编:
 *  · `id`:会话 id。开线程的结果原话里有一句「会话 id <id>」;发话的参数可以直接给会话 id;
 *  · `ordinal`:短号。开线程的结果里有「线程 T3 已开」,发话的参数多半是「T3」;
 *  · `title`:开线程的参数里的标题 —— 结果还没回来(调用在跑)时只有它,卡上先画一行标题。
 */
export interface ThreadMention {
  readonly kind: 'open' | 'send'
  readonly id: string | null
  readonly ordinal: number | null
  readonly title: string | null
}

/** 开线程的结果里那两句(后端原话的固定格式:`线程 T3 已开,会话 id <id>;……`)。 */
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
