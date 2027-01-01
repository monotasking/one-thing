import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// 字体在样式之前:@font-face 得先声明,tokens.css 里的 --font-ui 才有东西可指。
// 本地 woff2,不连 fonts.googleapis.com —— 构建产物离线可用(见 assets/fonts/fonts.css)。
import './assets/fonts/fonts.css'
import './styles/global.css'
import './styles/typeset.css'
import './stage/store'
import App from './App'
import { whenConnected } from './platform/connection'
import { backendHas, LEGACY_RPC } from './platform/backend-capabilities'
import { useSessionsSource } from './data/sessions-source'
import { useAgentsSource } from './data/agents-source'
import { useModelsSource } from './data/models-source'
import { useWorkspaceStore } from './workspace/store'
import { restoreThemeSnapshot } from './theme/theme-source'
import { startThemeColors } from './theme/theme-start'
import { startWindowBackground } from './theme/window-background'
import { startShellResources } from './resources/shell-host'
import { startReadingAxes } from './reading/apply'
import { startWorkspaceApply } from './workspace/apply'
import { startPerSpaceLayout } from './workspace/layout-scope'
// 内容种类的注册 barrel。**必须排在 startWorkbench() 之前** —— 播种(出厂那片
// 聊天叶)与「未知种类剔除」两件事都要读这张表。它不在 workbench/store 里 import,
// 理由是那会造一条 import 环(病历在那只文件头上)。
import './content/kinds'
/*
 * **引用种类的注册 barrel**(09-12)。import 它**就是**「这台上认得哪几种引用」
 * —— 文件 / 目录 / 命令 / 技能 / 插件 / 提示词 / 网页。抽屉、草稿出口、气泡三处
 * 都会自己再 import 一次(「谁要查表,谁负责保证表是装好的」),这一行管的是
 * **第一帧**:composer 与消息列表挂载之前表就该是满的。
 */
import './references'
/*
 * **启动瓦的注册**(W6-a,`stage/launchers.ts`)。与上面那张表逐字同一个体例:
 * import 它**就是**「这台上哪几块瓦是启动瓦」。今天四块(目录 / 终端 / 浏览器 / 改动)。
 * 它排在这里而不是 `stage/store` 里,理由与内容种类那一句相同 —— 那会造一条
 * import 环(`stage/store` → 这只 → `workbench/store` → …)。
 */
import './content/files-launcher'
/* T1:「终端」那块瓦也是启动瓦(方案 §2.1-6)。 */
import './content/terminal-launcher'
import { startBrowserTabUpkeep } from './content/browser-launcher'
/* 「改动」面:那块瓦也是启动瓦(正本 `docs/changes-panel-2026-09.md` §3.2)。 */
import './content/diff-launcher'
import './content/git-launcher'
import { startWorkbench, useWorkbenchStore } from './workbench/store'
import { startFocusLeafMemory } from './workbench/focus-leaf-memory'
import { startNavigateHistory } from './workbench/navigate-history'
import { sessionShownIn } from './content/session-ref'
import { startAgentNotices } from './data/agent-notices-source'
import { startCredentialsLock } from './data/credentials-lock-source'
import { startBackendHost } from './data/backend-host-source'
import { startNavigateBridge } from './data/next/navigate-next'
import { startTaskAttention } from './tasks/tasks-attention'
import { startBoardAttention } from './expose/board-attention'
import { startStage, useStageStore } from './stage/store'
import { startSessionStatus } from './data/session-status'
import { startSpinClock } from './ui/spin-clock'
import { startScrollIndicator } from './components/scroll-indicator'
import { startSessionProjection } from './content/session-projection'
import { installCrashHandlers } from './services/crash'
import { startPerfProbe } from './services/perf'
import { getLogger } from './services/log'

const log = getLogger('boot')

// 崩溃捕获与性能探针**在一切之前**装上:它们要能接住启动期的错与首屏的长帧。
// 两个都是幂等的,也都不依赖 core —— 连不上 core 的那条路径同样带着它们。
installCrashHandlers()
startPerfProbe()

// 阅读轴(字号 / 密度 / 列宽 / 动效)也在一切之前贴上:它读的是 localStorage,
// **不经过 core**,所以不必等连通 —— 连不上时读者调过的字号照样成立。
// 放在 createRoot 之前是为了首帧就是最终版式:先画一屏 14px 再跳成 16px 是可见的。
startReadingAxes()

// 当前工作区同理:id 与色标读的是 localStorage,不经过 core。贴在 createRoot 之前,
// 首帧的瓦面就是最终的那一格色 —— 先画一格默认紫再跳成用户的蓝同样是可见的。
// 列表本身要等连通(Dock 挂上时 load 一次),那时这条订阅会把真名字的字标补上。
startWorkspaceApply()

// 颜色同理,而且它是这几条里最刺眼的一条:主题表从前只能等连上 core、问完设置
// 与系统明暗、再等 themes.apply 整趟回来才贴,真店上半秒的暖纸闪成 one-light。
// 这一句读的是 localStorage 里**上一次 apply 成功的那张表**,不经过 core,贴在
// createRoot 之前 —— 首帧就是最终色。没快照(从没连上过 core 的 origin)什么都不
// 做,palette.css 的静态值照旧顶着。连通之后 startThemeSource() 照常真 apply 一次
// 做校正:快照只贴像素、不记判据(判词在 theme/theme-source.ts 文件头)。
restoreThemeSnapshot()
startWindowBackground()

// 家具跟着工作区走(T-W1)。同样在 createRoot 之前,同样一个字节的网都不碰 ——
// 五个面的家具账全在 localStorage 里,它们的**首帧**已经由各自 persist 的 merge
// 摊开了(那是同步的);这一步接的是**此后的切换**。
//
// 为什么是在这里显式接、而不是各 store 自己在模块作用域里接:那样会撞上这台壳
// 既有的 import 环(stage/store → stage/items → stage/types → i18n → stage/store),
// 真机上表现为启动即 TDZ 崩溃。病历与判据写在 workspace/layout-scope.ts 文件头。
startPerSpaceLayout()

// 拼贴台播种 + 洗一遍存量档案(W1)。同样在 createRoot 之前、同样一个字节的网都
// 不碰:树在 localStorage 里,它的**首帧**已经由 persist 的 merge 摊开了;
// 这一步补的是「种类表此刻才装好」那一半 —— 出厂那片聊天叶、以及存量档案里
// 认不得的种类的剔除。幂等。
// 形态机接线(W4)。**排在 startWorkbench 之前**:它先把存量家具(架子 tab /
// 浮窗)折进树,`startWorkbench()` 那一遍洗存量才洗得到它们;再接上「树 → 形态机
// 那三格」的投影(判词在 stage/residency.ts 文件头)。同样一个字节的网都不碰。
// 为什么是显式一句而不是模块副作用:这只文件里那条存量 import 环会让模块作用域
// 里的接线读到 TDZ(病历写在 stage/store.ts 末尾那段与 workspace/layout-scope.ts)。
startStage()

// 「哪条会话在跑 / 在等你」的跨会话读数:侧栏那一行只读表,订阅归这里(幂等)。
startSessionStatus()

/*
 * 「所有正在运行的圈同一个相位」(2026-10-27)。CSS animation 从各元素挂载那一刻计时,
 * 两颗圈挂载时刻差多少相位就差多少;这里用一个时钟写 `--spin-angle`,大家只读它。
 * 幂等;`prefers-reduced-motion` 与后台标签时它自己停。
 */
startSpinClock()

/*
 * 滚动条平时隐、滚动时显(11-25 用户拍),贴边、不占宽度(12-04 用户拍)。这只监听
 * 往正在滚的那个容器身上挂一格 `data-scroll-active`,同时把一条悬浮拇指画在它
 * 滚动口的边缘(原生滚动条已收成 0 宽,见 styles/global.css)。不读任何数据面,
 * 所以排在连通之前。
 */
startScrollIndicator()

startWorkbench()

/*
 * **「刚才在哪一片叶」**(2026-11-27 用户报障:热更新之后当前 session / tab 的位置
 * 换了)。树本身在 localStorage 里、tabs 与活动格都回得来,丢的只有 `focusLeafId`
 * 那格瞬态;这一层把它从「模块实例的寿命」延长到「这扇窗的寿命」
 * (`sessionStorage`,`composer/drafts.ts` 那条救生圈的同一条路)。
 *
 * **排在 `startWorkbench()` 之后**:它要读一棵播过种、种类已经装好的树
 * (认不出的叶 id 一律当没记过)。判词整段在 `workbench/focus-leaf-memory.ts`。
 */
startFocusLeafMemory()

/*
 * **「刚才看过什么」**(2026-11-28):顶栏那对 `< >` 与 ⌘[ / ⌘] 的账。排在
 * `startWorkbench()` / `startFocusLeafMemory()` **之后** —— 起点要读一棵播过种、
 * 焦点已经铺回去的树。`reveal` 由这里递进去:让一个区域露脸是形态机的事,而
 * `workbench` 不认识 `stage`(那会造一条环,先例 `stage/open-item`)。
 */
startNavigateHistory({ reveal: (region) => useStageStore.getState().revealRegion(region) })

const root = document.getElementById('root')
if (!root) throw new Error('#root not found')

/*
 * 后端进程的样子(第④步批 2b):后端是桌面拉起的子进程,它在不在、崩没崩只有主进程答得出,经 preload 推过来。
 * 排在连通**之前**:后端起不来时连接那条路要等它把三次重拉试完,而「后端已停止。」横幅不该跟着等。
 * 浏览器壳没有那条口,这一句什么都不起。
 */
void startBackendHost()

// D0:挂载前先把宿主给的 `{baseUrl, token}` 灌进传输面(浏览器直开时整步跳过)。
// 连不通也照常挂载 —— 外壳不依赖数据面,错误留在 `window.__d0.error` 上,
// 会话侧则在总览里显示「没连上 core」的空态(D1:**不回退 mock**)。
void whenConnected().finally(() => {
  /*
   * 「当前会话」那条投影(W5-b):树 → `expose.currentSessionId` / `envSessionId`
   * + 聊天数据机器那本引用账。**排在 `startWorkbench()` 之后**:它开工那一刻要读
   * 一棵已经播过种的树。幂等。判词在 `content/session-projection.ts`(接线为什么不在
   * 模块作用域里,那儿也写着)。
   *
   * **S4-b 笔 2 起它排在连通之后、启动表第一项**:这一遍会按树上开着的会话造聊天数据机器,
   * 而造哪一种机器要看这台壳连的是哪一种后端 —— 那一格在连通那一刻才落定
   * (`platform/backend-kind.ts`)。排在连通之前,开关开着时造出来的会是旧机器。
   * 挪到这里不改旧后端下的次序:React 本来就在这一段里才挂载,机器起底本来就要等连通,
   * 它仍然排在会话列表与其余启动项之前(首屏那两条边照旧先宣布)。
   */
  startSessionProjection()
  /*
   * 启动时把主进程里界面上哪儿都没有的网页关掉(2027-01-01 标签整理;判词在
   * `content/browser-launcher.tsx` 的 `startBrowserTabUpkeep`)。自己等两秒、只跑一次;
   * 浏览器壳没有内置浏览器,那一句读不到表就什么都不做。
   */
  startBrowserTabUpkeep()
  /*
   * **启动表**(S4-b 笔 12):一行一项,每行自述它要后端挂着哪份契约(`requires`,判据在
   * `platform/backend-capabilities.ts`),这里逐行问一句、挂着才起 —— 这只文件不读「连的是哪一种后端」。
   * 次序与从前逐字相同(会话列表 → 模型 → 旧接口那几项)。
   */
  for (const item of STARTUP) {
    if (backendHas(item.requires)) item.start()
  }
  /*
   * `<StrictMode>` 是**开发构建里才有身体的东西**:模拟卸载 → 再挂载、effect 跑两遍
   * 这些检查全部由 react-dom 的 development 版实现,production 版里它是空操作
   * (S3 结案的反证读数逐字如此)。所以「让门也吃到那一串重挂」不是在这里加一个
   * 开关能办到的事 —— 它是**换一份 react-dom**。那条路走的是构建产物:
   * `npm run app:build:strict` 出一份 `dist-strict/`(development 模式的 `vite build`,
   * 不是 dev server),由 `electron/main.ts` 的 `ONETHING_GATE_DIST` 指过去。
   */
  log.info('mounting shell')
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})

/** 启动表的一行:要哪份契约(缺席 = 两种后端下都起)、起它的那一句。只在连通之后被逐行问一次。 */
interface StartupItem {
  readonly requires?: string
  readonly start: () => void
}

/**
 * 启动表本体。会话列表、模型与工作区列表两种后端下都起(实现经 `data/backends.ts` 挑);agent 名册、主题、壳侧资源、
 * agent 提醒几项**只有旧实现**,走的是旧后端的 `/api/rpc` 信封(`LEGACY_RPC`)—— 新后端不挂它,所以在那一侧不起(S4-b
 * 笔 2 起的「只在旧后端下起」那一支,今天由这张表说):agent 名册(U48:会话不指定 agent)、主题(U48 ①:主题以后进新后端
 * 的设置)、壳侧资源登记(B 组:AI 操作工作台)、agent 提醒(B 组:ACP)。末尾一项是任务面那颗「有事等你」的点(只有新后端
 * 有流程,旧后端下它的数据层答 undefined、什么都不起)。哪一项换上新实现,就把它的 `requires` 改成那份契约的 id。
 */
const STARTUP: readonly StartupItem[] = [
  // D1:会话数据源在这里启动一次(拉 listMeta + 订 SSE)。放在挂载之前是因为
  // 它自己是异步的 —— 组件挂上时看到的是 'loading',数据到了自然重渲染。
  { start: () => void useSessionsSource.getState().start() },
  /*
   * 模型侧同理(S4-b 笔 8 起两种后端下都起,实现经 `data/backends.ts` 挑):旧后端拉设置(名册与目录
   * 都懒,抽屉打开时才拉,见 `data/models-backend-legacy.ts` 文件头);新后端订上「目录 / 环境旧了」的推送,
   * 并把当前空间那一份 `models.list` 先问上(后端内存里的一次读,不碰网)。
   */
  { start: () => void useModelsSource.getState().start() },
  // agent 名册同理:连通后拉一次(失败自己重试一次就停)。拉不到不挡任何事 ——
  // 顶栏那枚徽退成「默认助手」,菜单里一行灰字说名册不可用。
  { requires: LEGACY_RPC, start: () => void useAgentsSource.getState().start() },
  // D2:颜色从主题管道来。同样是异步的 —— 变量表到之前,palette.css 的静态值
  // 先顶着(浏览器直开 / 没连上 core 时它就是最终值,见 theme-source 文件头)。
  { requires: 'theme', start: () => void startThemeColors() },
  /*
   * **这扇壳把自己交给 core**(原子 K2b-2b,`docs/design/atom-2026-09.md` §5 /
   * §10.2)。它排在这里而不是模块作用域里,理由与上面几条逐字相同:登记要一个
   * 连通之后才存在的客户端。**幂等**;连不上 / 登记被拒都不挡任何事 —— 那时这台
   * 壳照常用,只是 core 那边没有 `workbench` 这个命名空间(AI 开不了面板,别的
   * 一切照旧)。拆卸(含 HMR)在 `resources/shell-host.ts` 自己那一段。
   */
  { requires: LEGACY_RPC, start: () => startShellResources() },
  /*
   * agent 发给人的提醒(`agent:notification`,ACP A2-c)。连通之后起一条订阅,理由同上;
   * 「会话在不在屏上」由这里递进去 —— 数据层不认识拼贴树。窗口整个不可见(最小化 / 在
   * 别的桌面)也算不在屏上:那时只落一行系统行,人是看不见的。
   */
  {
    requires: LEGACY_RPC,
    start: () =>
      void startAgentNotices({
        isSessionOnScreen: (sessionId) =>
          document.visibilityState === 'visible' && sessionShownIn(useWorkbenchStore.getState().regions, sessionId),
      }),
  },
  /*
   * 凭证锁定状态(第④步批 0):连通之后问一次、订 `credentials:locked`。锁着时顶部那一排通知里亮一条
   * 不自动消失的横幅(带「重试」),服务商列表上画锁;连不上不挡任何事。
   */
  { requires: 'credentials', start: () => void startCredentialsLock() },
  // 工作区列表同理:连通之后拉一次。拉不到不挡任何事 —— 瓦面退成兜底图标,
  // 总览上一句「读不到」加后端原话(与 agent 名册那条同一口径)。
  // **当前是哪个工作区**不在这一步:它读的是 localStorage,上面 startWorkspaceApply()
  // 早就贴好了 —— 后端没有「当前空间」这个概念(契约见 data/spaces-port.ts)。
  // 10-26 起两种后端下都起(端口两套实现,`data/spaces-port.ts`):说的是 `spaces` 那份契约。
  { requires: 'spaces', start: () => void useWorkspaceStore.getState().load() },
  // 有任务在等你确认:Dock 上「任务」瓦亮点 + 一条提醒(10-26)。只有新后端有流程;旧后端下数据层答 undefined,这一句什么都不起。
  { requires: 'job', start: () => startTaskAttention() },
  { requires: 'session', start: () => startBoardAttention() },
  /*
   * **「后退 / 前进」的遥控器**(2026-12-02):壳向后端报到、报「此刻在看哪一格」,
   * 后端把 `navigate.back` / `forward` 推回来时调 `navigateBack()` / `navigateForward()`
   * —— 与顶栏 `< >`、⌘[ / ⌘] 同一对函数(契约与判词在 `packages/contract/navigate.ts`)。
   * 旧后端没有这份契约:旧后端答「全有」,这一行照样起,但壳那一侧 `whenNextConnected()`
   * 永远不 resolve,等于什么都不做。
   */
  { requires: 'navigate', start: () => startNavigateBridge() },
]
