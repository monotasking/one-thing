import { AppShell } from './components/AppShell'
import { Gallery } from './dev/Gallery'
import { InputLab } from './dev/InputLab'
import { VegaLab } from './dev/VegaLab'
import { MusicLab } from './dev/MusicLab'
import { PetLab } from './dev/PetLab'
import { TodoLab } from './dev/TodoLab'
import { SessionMergeStateLab } from './dev/SessionMergeStateLab'
import { SessionMergeInteractiveLab } from './dev/SessionMergeInteractiveLab'
import { WorkingLab } from './dev/WorkingLab'
import { ChatLayoutLab } from './dev/ChatLayoutLab'
import { PerfHud, perfHudEnabled } from './dev/PerfHud'

/**
 * ?gallery 时渲染组件库规格页取代外壳。它是 dev 工具页,不是产品的一条路由 ——
 * 所以判据就一个查询参数,没有 router,也不进 Dock。
 *
 * 性能 HUD 同理是 dev 工具,但它是**叠加**而不是取代:开着的时候两种页面上都在。
 * 开关读一次 localStorage(缺省一律关,'1' 显式开),不订阅 —— 改了开关要刷新页面,
 * 这是刻意的:HUD 自己不该为了响应一个排障开关而每次渲染都去读盘。
 */
export default function App() {
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : undefined
  const gallery = params?.has('gallery') ?? false
  // ?music-lab:音乐面宽度实验台(假端口喂样本,不碰真 store)。
  const musicLab = params?.has('music-lab') ?? false
  // ?todo-lab:待办编辑器实验台(内存文档 + 一致性自测,不碰真 store)。
  const todoLab = params?.has('todo-lab') ?? false
  // ?pet-lab:宠物实验台(活动与话语由开关喂,不接后端)。
  const petLab = params?.has('pet-lab') ?? false
  // ?session-merge-state-lab:合并 session item 的状态样例。
  const sessionMergeStateLab = params?.has('session-merge-state-lab') ?? false
  // ?session-merge-interactive-lab:合并 session item 的可交互样例。
  const sessionMergeInteractiveLab = params?.has('session-merge-interactive-lab') ?? false
  // ?working-lab:working group 全流程实验台(真 ToolCard,假数据)。
  const workingLab = params?.has('working-lab') ?? false
  const layoutLab = params?.has('layout-lab') ?? false
  // ?input-lab:一个组件的候选形在真实上下文里比(真组件,可点可打字)。
  const inputLab = params?.has('input-lab') ?? false
  const vegaLab = params?.get('vega') ?? null
  return (
    <>
      {layoutLab ? (
        <ChatLayoutLab />
      ) : workingLab ? (
        <WorkingLab />
      ) : petLab ? (
        <PetLab />
      ) : sessionMergeStateLab ? (
        <SessionMergeStateLab />
      ) : sessionMergeInteractiveLab ? (
        <SessionMergeInteractiveLab />
      ) : todoLab ? (
        <TodoLab />
      ) : musicLab ? (
        <MusicLab />
      ) : inputLab ? (
        <InputLab />
      ) : vegaLab !== null ? (
        <VegaLab name={vegaLab} />
      ) : gallery ? (
        <Gallery />
      ) : (
        <AppShell />
      )}
      {perfHudEnabled() ? <PerfHud /> : null}
    </>
  )
}
