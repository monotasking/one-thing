import type { ProjectedWriter } from '../data/chat-view-types'
import { plainExcerpt } from '../data/session-excerpt'
import type { TFn } from '../i18n'
import { sentBody, sentState } from './message-senders'

export interface EndedCall {
  readonly kind: 'command' | 'tool'
  readonly label: string
  readonly what: string
  readonly ending: string | null
  readonly failed: boolean
}

const CALL = /\[#\d+ ([\s\S]*?) 结束了(?::([\s\S]*?))?;输出用 read #\d+ 读\]/g
const TOOL_LABEL = /^[a-z][\w.-]* \{\s*"[^"]+"\s*:\s*"((?:\\.|[^"\\])*)/
const LEADING_CD = /^cd\s+\S+\s*&&\s*/
const EXIT = /^exit (\S+)$/
const DONE_WITH = /^办成了[:：]\s*/
const REPORT_STATE = /^\[#.+?」([\s\S]+?);(?:下面是它最后的回复|它没有写回复)\]/

export function endedCalls(text: string): readonly EndedCall[] {
  return [...text.matchAll(CALL)].map(([, label = '', rawEnding]) => {
    const asked = TOOL_LABEL.exec(label)?.[1]
    const ending = rawEnding?.trim() || null
    const exit = ending === null ? undefined : EXIT.exec(ending)?.[1]
    return {
      kind: asked === undefined ? 'command' : 'tool',
      label,
      what: asked ?? label.replace(LEADING_CD, '').split('\n')[0]!.trim(),
      ending,
      failed: exit !== undefined && exit !== '0',
    }
  })
}

function callGist(call: EndedCall, t: TFn): string {
  return t(call.failed ? 'chat.sent.callFailed' : 'chat.sent.callDone', { what: call.what })
}

export function sentGist(writer: ProjectedWriter, text: string, t: TFn): string {
  if (writer.kind === 'task') {
    const calls = endedCalls(text)
    if (calls.length > 0) return calls.map((call) => callGist(call, t)).join('; ')
  }
  const state = REPORT_STATE.exec(text.trim())?.[1]
  if (state !== undefined && DONE_WITH.test(state)) return plainExcerpt(state.replace(DONE_WITH, ''))
  return plainExcerpt(sentBody(text)) || sentState(text) || t('chat.sentFinished')
}
