import { registerSessionAside } from '../../content/session-asides'
import { registerToolCardFace } from '../../content/tools/card-faces'
import { THREAD_CARD_FACE } from '../../content/tools/presenters/threads'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { ProjectDrawer, ProjectDrawerToggle } from './ProjectDrawer'
import { useIsProject } from './ProjectView'
import { ThreadToolCard } from './ThreadToolCard'

/**
 * **项目视图登记的两行**(S4-b 笔 5b 立;10-25 方案一 · 侧抽屉改成这两行):
 *  · 会话叶旁边(登记表与判词在 `content/session-asides.tsx`):项目会话右边那条能收没的抽屉(`place: 'side'`),
 *    连同顶带右端那枚开关(`Toggle`,会话叶自述的 `ContentKind.accessory` 里画);
 *  · 工具卡卡面(`content/tools/card-faces.ts`):线程那一族调用(呈现器自述 `face`)画成「开了线程」那张卡。
 * 笔 5b 那条线程顶带(「← 项目名 | T3 标题」)随方案一退役:点线程不再进线程那一格叶,看线程在抽屉里。
 *
 * 只有新会话列表在场时有(`available`:数据层 `sessionSidebar()` 答得出 = 新后端;旧后端没有项目这回事,会话叶一个 DOM
 * 都不多)。卡面那一行照登记(旧后端没有这两只工具,登记了也查不到;卡面自己在新会话列表不在场时退回工具卡)。
 * 挑的那一下仍只在 `data/backends.ts`:这里只问数据层答没答。
 */
const available = () => sessionSidebar() !== undefined

const unregister = [
  registerSessionAside({
    id: 'project-drawer',
    place: 'side',
    available,
    useShown: useIsProject,
    Component: ProjectDrawer,
    Toggle: ProjectDrawerToggle,
  }),
  registerToolCardFace(THREAD_CARD_FACE, ThreadToolCard),
]

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const off of unregister) off()
  })
}
