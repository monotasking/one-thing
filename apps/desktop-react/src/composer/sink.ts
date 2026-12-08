import {
  abortChatRun,
  pushChatNotice,
  selectEngineBusy,
  sendChatMessage,
  useChatSourceOf,
} from '../data/chat-source'
import { useExposeStore } from '../expose/store'
import type { ResolvedSegment } from '../references/segment'
import { presentedNow } from '../references/presented'

export interface ComposerSink {
  send(
    text: string,
    attachments: number,
    sessionId: string,
    segments?: readonly ResolvedSegment[],
    files?: readonly File[],
  ): boolean
  notice(kind: 'ask-rejected', sessionId: string): void
  abort(sessionId: string): void
  startSession(): Promise<string | undefined>
}

const realSink: ComposerSink = {
  send: (text, attachments, sessionId, segments, files) =>
    sendChatMessage(text, attachments, sessionId, segments, files, presentedNow(segments)),
  notice: (kind, sessionId) => pushChatNotice(kind, sessionId),
  abort: (sessionId) => abortChatRun(sessionId),
  startSession: () => useExposeStore.getState().newSessionInCurrentProject({ carryDraft: false }),
}

let sink: ComposerSink | undefined

export function configureComposerSink(next: ComposerSink | undefined): void {
  sink = next
}

export function composerSink(): ComposerSink {
  return sink ?? realSink
}

export function useComposerBusy(sessionId: string): boolean {
  return useChatSourceOf(sessionId, selectEngineBusy)
}
