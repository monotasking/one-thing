import { registerSessionAside } from '../../content/session-asides'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { ProjectBoard, ThreadBand, useIsProject, useIsThread } from './ProjectView'

/**
 * **项目视图在会话叶旁边登记的两行**(S4-b 笔 5b;登记表与判词在 `content/session-asides.tsx`)。
 *
 * 只有新会话列表在场时有(`available`:数据层 `sessionSidebar()` 答得出 = 新后端;旧后端没有项目这回事,会话叶一个 DOM
 * 都不多)。挑的那一下仍只在 `data/backends.ts`:这里只问数据层答没答。
 */
const available = () => sessionSidebar() !== undefined

const unregister = [
  registerSessionAside({ id: 'project-board', place: 'side', available, useShown: useIsProject, Component: ProjectBoard }),
  registerSessionAside({ id: 'thread-band', place: 'top', available, useShown: useIsThread, Component: ThreadBand }),
]

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const off of unregister) off()
  })
}
