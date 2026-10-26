import { useState } from 'react'
import type { SessionMarker } from '../../expose/types'
import { useChatSourceOf } from '../chat-source'
import type { ChatSourceState } from '../chat-backend'
import type { ProjectedMessage } from '../chat-view-types'
import type { TocBackend } from '../toc-backend'

/**
 * 目录 rail 的**新后端**那一套(判词在 `../toc-backend.ts`):键从机器手里那份折账推 —— 屏上这条分支的用户消息,次序与消息列
 * 相同(同一份 `messages`),标签是那句话的第一行(过长由 rail 自己截)。没有章(`null`),rail 只画键。不发任何请求。
 *
 * 流式期间 `messages` 每帧是一只新数组,而键只在用户消息增减或换了时才变:按 (id, 标签) 逐条比,没变就交回上一次那个数组,
 * rail 不跟着每帧重渲。
 */
const PREVIEW_MAX = 120

function previewOf(message: ProjectedMessage): string {
  const line = message.content.split('\n').map((one) => one.trim()).find((one) => one.length > 0) ?? ''
  return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX - 1)}…` : line
}

function markersOf(messages: readonly ProjectedMessage[]): SessionMarker[] {
  return messages.filter((message) => message.role === 'user').map((message) => ({ id: message.id, preview: previewOf(message) }))
}

function sameMarkers(a: readonly SessionMarker[], b: readonly SessionMarker[]): boolean {
  return a.length === b.length && a.every((marker, index) => marker.id === b[index].id && marker.preview === b[index].preview)
}

/** 一只选择器带一格自己的记忆(按 hook 实例造一只):`messages` 没换就当场交回;换了而键没变,交回上一次那个数组。 */
export function markerSelector(): (state: ChatSourceState) => readonly SessionMarker[] | undefined {
  let seen: readonly ProjectedMessage[] | undefined
  let last: readonly SessionMarker[] | undefined
  return (state) => {
    if (state.status !== 'ready' || state.messages === seen) return last
    seen = state.messages
    const next = markersOf(state.messages)
    if (last === undefined || !sameMarkers(last, next)) last = next
    return last
  }
}

function useNextMarkers(sessionId: string): readonly SessionMarker[] | undefined {
  const [select] = useState(markerSelector)
  return useChatSourceOf(sessionId, select)
}

export const nextTocBackend = (): TocBackend => ({
  ensure: () => undefined,
  reads: {
    useMarkers: useNextMarkers,
    useChapters: () => null,
  },
})
