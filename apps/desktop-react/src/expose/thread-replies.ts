import { useShallow } from 'zustand/react/shallow'
import { useChatSourceOf } from '../data/chat-source'
import { projectedSenderOf, type ProjectedMessage } from '../data/chat-view-types'
import { sentBody } from '../content/message-senders'
import { threadRefKeyOfSent } from '../content/tools/presenters/threads'

type Replies = ReadonlyMap<string, ProjectedMessage>

const READ = new WeakMap<readonly ProjectedMessage[], Replies>()

export function threadReplies(messages: readonly ProjectedMessage[]): Replies {
  const known = READ.get(messages)
  if (known !== undefined) return known
  const replies = new Map<string, ProjectedMessage>()
  for (const message of messages) {
    const sender = projectedSenderOf(message)
    if (sender === undefined || sentBody(message.content) === '') continue
    replies.set(threadRefKeyOfSent(message.content) ?? sender, message)
  }
  READ.set(messages, replies)
  return replies
}

export function useThreadReplies(sessionId: string): Replies {
  return useChatSourceOf(sessionId, useShallow((st) => threadReplies(st.messages)))
}
