import { registerSessionAside } from '../../content/session-asides'
import { registerMessageRefKind } from '../../content/message-ref-kinds'
import { threadRefKeyOf } from '../../content/tools/presenters/threads'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { ProjectDrawer, ProjectDrawerToggle } from './ProjectDrawer'
import { useHasThreadBoard } from './ProjectView'
import { ThreadRefs } from './ThreadRefs'

const available = () => sessionSidebar() !== undefined

const unregister = [
  registerSessionAside({
    id: 'project-drawer',
    place: 'side',
    available,
    useShown: useHasThreadBoard,
    Component: ProjectDrawer,
    Toggle: ProjectDrawerToggle,
  }),
  registerMessageRefKind({ available, keyOf: threadRefKeyOf, Component: ThreadRefs }),
]

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const off of unregister) off()
  })
}
