import { sessionContextBackend } from '../../data/session-context'
import { registerSessionAside } from '../session-asides'
import { SessionContextDrawer } from './SessionContextDrawer'

/**
 * **「上下文明细」登记的一行**(10-26;登记表与判词在 `content/session-asides.tsx`):聊天右边那条抽屉(`place: 'side'`)。
 * 入口是输入框读数环上的「明细」,不在顶带上另开一枚开关。
 *
 * 只有数据层答得出明细时有(`available`:`sessionContextBackend().context` 在 = 新后端;旧后端没有这件事,会话叶一个 DOM
 * 都不多)。每一格会话叶都挂一份外壳(收着时宽 0、`inert`),开没开由抽屉自己读,所以 `useShown` 恒为真 —— 开合要有
 * 收的动画,外壳就不能随开合挂卸。挑的那一下仍只在 `data/backends.ts`:这里只问数据层答没答。
 */
const available = () => sessionContextBackend().context !== undefined
const always = () => true

const unregister = registerSessionAside({
  id: 'session-context',
  place: 'side',
  available,
  useShown: always,
  Component: SessionContextDrawer,
})

if (import.meta.hot) import.meta.hot.dispose(() => unregister())
