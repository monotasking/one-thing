import { registerInlineMention } from '../../content/inline-mentions'
import { registerSessionHome } from '../../content/session-home'
import { registerMessageSender } from '../../content/message-senders'
import { registerMessageRefKind } from '../../content/message-ref-kinds'
import { threadRefKeyOf } from '../../content/tools/presenters/threads'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { edgeRegion } from '../../workbench/regions'
import { THREAD_MENTION } from '../thread-mention'
import { ThreadMention } from './ThreadMention'
import { ThreadRefs } from './ThreadRefs'
import { ThreadSender } from './ThreadSender'

const available = () => sessionSidebar() !== undefined

const THREAD_HOME = edgeRegion('right')

const unregister = [
  registerMessageRefKind({ available, keyOf: threadRefKeyOf, Component: ThreadRefs }),
  registerMessageSender({ available, Component: ThreadSender }),
  registerSessionHome((id) => (sessionSidebar()?.store.getState().cards.get(id)?.parentId ? THREAD_HOME : null)),
  registerInlineMention({ available, pattern: THREAD_MENTION, Component: ThreadMention }),
]

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const off of unregister) off()
  })
}
