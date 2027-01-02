import { registerInlineMention } from '../../content/inline-mentions'
import { registerSessionHome } from '../../content/session-home'
import { registerMessageSender } from '../../content/message-senders'
import { registerMessageRefKind } from '../../content/message-ref-kinds'
import { threadRefKeyOf, threadRefKeyOfSent } from '../../content/tools/presenters/threads'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { edgeRegion } from '../../workbench/regions'
import { THREAD_MENTION } from '../thread-mention'
import { useSidebar } from './ProjectView'
import { ThreadMention } from './ThreadMention'
import { ThreadRefs } from './ThreadRefs'
import { ThreadSender, ThreadSenderOpen } from './ThreadSender'

const available = () => sessionSidebar() !== undefined

const useOwnThread = (sessionId: string, fromSessionId: string | undefined) =>
  useSidebar((st) => fromSessionId !== undefined && st.cards.get(fromSessionId)?.parentId === sessionId)

const THREAD_HOME = edgeRegion('right')

const unregister = [
  registerMessageRefKind({ available, keyOf: threadRefKeyOf, keyOfSent: threadRefKeyOfSent, useAsksHere: useOwnThread, Component: ThreadRefs }),
  registerMessageSender({ available, Component: ThreadSender, Open: ThreadSenderOpen }),
  registerSessionHome((id) => (sessionSidebar()?.store.getState().cards.get(id)?.parentId ? THREAD_HOME : null)),
  registerInlineMention({ available, pattern: THREAD_MENTION, Component: ThreadMention }),
]

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const off of unregister) off()
  })
}
