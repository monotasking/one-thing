import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent } from 'react'
import { useT } from '../../i18n'
import { ChevronDown, resolveIcon } from '../../components/icons'
import { DEV_COMMANDS } from '../data'
import { mergeCommands, useBuiltinCommands, useCommandsSource } from '../../data/commands-source'
import { useMeterSource } from '../../data/meter-source'
import { sessionContextBackend } from '../../data/session-context'
import { openSessionContext } from '../../content/session-context/session-context-drawer'
import { useAcpSessionState } from '../../data/acp-session-state-source'
import { choiceNameOf, claimsOfState } from '../agent-claims'
import { useSkillsSource } from '../../data/skills-source'
import { mentionsWaitForComposition } from '../../data/file-mentions-source'
import {
  ensureCatalog,
  modelMutation,
  selectKey,
  useCurrentModelSelection,
  useThinkingState,
} from '../../data/models-source'
import { useAsyncPending } from '../../data/kernel'
import { useExposeStore } from '../../expose/store'
import { useBindWorkdir } from '../../content/files/bind-workdir'
import { baseNameOf } from '../../data/files-source'
import { composerSink, useComposerBusy } from '../sink'
import { readComposerDraft, saveComposerDraft, saveComposerDraftText } from '../drafts'
import type { ComposerDraft } from '../drafts'
import { composerStoreFor, revokeAllAttachments, useComposerStoreOf } from '../store'
import { ComposerSessionContext } from '../session-context'
import { configureComposerReferenceSink } from '../references'
import { isTypingTarget, thinkingLabel, thinkingRungOf } from '../transitions'
import { useComposerSend } from '../useComposerSend'
import { transferFiles } from '../transfer-files'
import { useEscStop } from '../useEscStop'
import { usePickDrawer } from '../usePickDrawer'
import { FocusScope } from '../../focus/FocusScope'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFloatDismiss } from '../../ui/float'
import { IconButton } from '../../ui/IconButton'
import { Tooltip } from '../../ui/Tooltip'
import { AskForm } from './AskForm'
import { bindComposerInteractions } from '../../data/composer-interactions'
import { interactionPort } from '../../data/interaction-port'
import { AttachmentStack } from './AttachmentStack'
import { ComposerInput } from './ComposerInput'
import type { ComposerInputHandle } from './ComposerInput'
import { DrawerModelPicker } from './DrawerModelPicker'
import { DrawerPickList } from './DrawerPickList'
import { ContextRing, MeterCard, MeterPop } from './MeterCard'
import { PermissionPill } from './PermissionPill'
import { StripBar } from './StripBar'
import { findComposerStrip, useComposerStripBars } from '../strips'
import { isStripDrawer } from '../types'
import s from './Composer.module.css'

const PaperclipIcon = resolveIcon('Paperclip')
const FolderIcon = resolveIcon('Folder')
/* ui-consume-allow: kbd-select-handwritten — 这是**图标名**不是键名。批 9c 把
 * 候选列表整只搬进 `usePickDrawer`(它 import 了 `ui/a11y/list-selection`),
 * 这个文件从此一句 ↑↓ 走法都没有;规则按 `'ArrowUp'` 字面扫,而发送键那颗
 * 上箭头图标恰好就叫这个名。 */
const SendIcon = resolveIcon('ArrowUp')
/** 忙态下发送键换的那张脸:方形停止。实心 —— 停止是一个「按下去就结束」的动作。 */
const StopIcon = resolveIcon('Square')

/**
 * 一块面板,三个器官(08-29 定稿的「Composer 形态学」):
 *
 *   本体行  —— write ⇄ ask 两种形态,交叉淡变;
 *   抽屉槽  —— **一个**槽,@ 文件 / 命令 / 模型 / 执行状态轮流住,后来者顶替先来者;
 *   状态条  —— 有执行时常驻,点它开合状态抽屉,执行完只换成绿点、不消失。
 *
 * 没有任何浮层菜单。两层不占布局的浮物挂在面板外:拍立得附件摞、读数明细卡 ——
 * 它们 absolute,所以 composer 的几何在任何时候都零变化。
 *
 * 这个文件只做**编排**:谁在场、谁让位、键盘归谁。判断在 transitions,状态在 store,
 * 三条自带状态的行为各自成 hook(09-02 批 9c 拆出来的四条切线):
 *   `usePickDrawer`    —— 抽屉里那位打字驱动的住户(候选、键盘位、选中);
 *   `useComposerSend`  —— 发送的三口(命令岔口、惰性建会话、两把防重闸);
 *   `useEscStop`       —— Esc 的两段式停止(预备态与它的三条拆除路);
 *   ~~`useComposerKeys`~~ —— **09-03 R2 退役**:这块面的键不再是一条 window
 *   监听,而是响应链上那一格的声明(Esc 三层 = `onEscape`,ask 的 ← → =
 *   作用域根上的行内结构键)。
 * 留在这里的只剩「谁在场」:store 的订阅、三条 hook 的接线、和那棵树。
 *
 * ── 三张状态表(09-01 用户令「状态先行」) ──────────────────────────────────
 *
 * **① 生命周期**(W5-c 路线 A 之后改口):这块面全仓仍旧只有**一个落点**,
 * 但那个落点从外壳挪进了**会话叶自己**(`content/kinds/session.tsx` 的
 * `.composerDock`)。于是「屏幕上有几块」不再是一句常识而是一条结构事实:
 * **有几片会话叶就有几块**,一片叶恰好一块,跟着叶挂、跟着叶卸。
 * 换宿主(叶搬进架子 / 撕成浮窗)由拼贴树的结构共享保证**不重挂**;
 * 「檐怎么合、滚动谁管、尺寸谁定」仍旧不成立 —— 那三问归包着它的那片叶。
 *   挂载:① `openMeter(sessionId)` 订读数(引用账 +1;无会话是缺席态,不发
 *   请求);② `ensureCatalog(selection.provider)` 拉当前这一家的目录(环要
 *   画百分比就得知道窗口多大;已拉过的直接返回);③ `ensurePluginCommands()` 与
 *   `ensureSkills(cwd)` —— **都不在这里**,它们懒在命令抽屉第一次开的时候
 *   (`usePickDrawer`);
 *   ④ `configureComposerReferenceSink(sessionId, …)` 登记「从外面落一枚引用」
 *   那一口(**按会话分格**,W5-c-2);
 *   ⑤ agent 会话才有:`useAcpSessionState(sessionId)` 冷读一次会话状态并订
 *   `acp:session-state`(模块级一条订阅,卸载不退 —— 它的寿命是那个数据模块)。
 *   卸载:① `revokeAllAttachments(sessionId)`(只销自己那一份);
 *   ② 那一口引用缝的撤销;③ `closeMeter(sessionId)` 还回读数那一格引用;
 *   ④ Esc 预备态那只计时器(在 `useEscStop` 里收)。另有两个跟着 hook 走的
 *   监听(`useComposerKeys` 的 window keydown、`useFloatDismiss` 的点外关),
 *   各自 effect 自己收。
 *
 * **② UI 生命状态**(09-12 结清了候选列表那三态):
 *   · empty —— 候选列表的「无匹配」,而它现在**只在 ready 且真的零条**时才说;
 *   · loading —— 候选在飞且手上没有旧候选时,列表画一行「正在找…」(纯文字,
 *     Spinner 只许在按钮内 / 状态栏);有旧候选就**留屏**,不闪。切模型仍旧只在
 *     药丸上挂 `aria-busy`,建会话 / 跑命令那两段往返**刻意**不画(理由在
 *     `useComposerSend` 的两把闸上);
 *   · error —— 候选拉失败:旧候选留屏 + 一行弱色错误文字(不换底)。命令失败仍旧
 *     走 `notify` 的通知面、不落在这块面上。
 *   · agent 会话(A2-c):药丸名 / 档位 / 模式粒读会话状态那一格(`useAcpSessionState`)。
 *     它还没答上来(冷读在飞 / agent 还没开过这条会话)= 缺席态:药丸照旧写 agent id、
 *     没有档位、没有模式粒 —— 不画骨架,答上来那一帧就地换字;非 agent 会话恒为缺席
 *     且零往返。
 *   判据整张表在 `DrawerPickList` 的文件头;那一行说哪句话由 `references/drawer`
 *   的 `buildPickView` 算,取数态是**每一种引用自述的一格**(`PickResult.status`)。
 *
 * **③ UI 交互状态**:
 *   · 药丸:rest / hover / focus 走 `ButtonBase` + `.modelPill` 皮肤;切模型在飞
 *     时挂 `aria-busy` 但**永不禁用**(禁了连抽屉都开不了,与 AgentChip 同一条
 *     律③),「不可再点」那一半的闸落在抽屉的 commit 里,两处读同一格
 *     (`selectKey(sessionId)`);
 *   · 发送键:一颗按钮两副面孔,`data-mode` 是「此刻是哪副面孔」的产地,
 *     `data-testid` 恒定(门按位置找它,不按状态找);
 *   · 输入框:占位符在 Esc 预备期换成「再按一次停止」—— 两段式的第一段是静默的;
 *   · **模式粒**(A2-c):rest / hover / focus 与药丸同一套(`ButtonBase` + `.modePill`);
 *     没有 pending —— 它只是一个入口,改模式的那一发在右卡那一格上挂忙态;只读的模式
 *     (agent 只报了 `modes`)照样可点,`data-mode-settable="false"`,右卡说为什么改不了;
 *   · **权限药丸**(10-26,`PermissionPill`):模型药丸的兄弟,皮与模式粒同一套、不弯腰;它的三张状态表在它自己的
 *     文件头(这一层只摆它的位置,数据层没有这只开关时它自己不画);
 *   · **`disabled` 全文件 0 处,是刻意的**:没有一个控件会因为「在飞」而变灰。
 *     空话不禁发送键(按下去什么都不发,话还在框里),忙时它换的是脸不是可用性。
 */
/**
 * 这块面板的两格 prop —— 两件都是**这一格叶自己的事实**,不是全局投影。
 */
export interface ComposerProps {
  /**
   * **交给谁**。叶递下来的(`content/kinds/session.tsx` 的 `sessionIdOfRef`),
   * 保留键那片叶读作空串(「是会话叶,但还没绑会话」)。
   */
  sessionId: string
  /**
   * **这一格的身份**(`ContentRefId`,`session:<key>`)。它挂在 `FocusScope` 的
   * `owner` 上,于是「切一格会话标签 → 焦点进它的输入面板」挑得出**这一格自己**
   * 那一份,而不是 MRU 猜一份(判词在 `workbench/focus-into.ts` 上)。
   */
  owner: string
}

/**
 * **这块面板按自己那两格 prop 记账,不跟着父组件重渲**(2026-09-21,闪烁探针
 * `scripts/probe-composer-flicker.mjs` 量出来的)。
 *
 * 病历:`content/kinds/session.tsx` 的 `SessionLeaf` 同时摆着消息流、落点高亮
 * 与这一格落位带,而**落点高亮是它自己的 state**(那时住在 `useChatToc` 里那个
 * `useState(0)`,滚动时由 `syncFromScroll` 写;那段目录同步已经随目录 rail 退役)。
 * 于是**人一滚,当前键一换,整片叶重渲,这块面板跟着重渲一遍** —— 探针在真机上数到的账:超量夹具上
 * 快滚 4.3s 提交 94 次、一路滚到顶 160 次、一分钟杂滚 428 次、6 万字思考流式
 * 期间 314 次(判据是 React 给面板里那只隐藏 `<input type=file>` 写 `type` 的
 * 次数 —— 节点身份自始至终没变,所以那是**重渲**不是重挂)。同一份夹具上短会话
 * 只有 3 次:那条会话只有两行,当前键换不动。
 *
 * 两格 prop 都是字符串(`sessionId` / `owner`),所以 `memo` 的默认浅比较**正好
 * 就是对的判据** —— 这块面板读到的其余一切都走它自己的订阅
 * (`useComposerStoreOf` / `composerSink` / 引用汇),父组件重渲本来就不带新消息
 * 给它。**它不改任何观感**:同样的输入,同样的输出,只是不再为别人的 state 重算一遍。
 *
 * 留账:这**不是**「滚动时输入框闪烁」那条报障的已证病根 —— 那条报障探针跑了
 * 17 个场景、DOM 层 15376 帧 + 像素层 6088 帧,一次都没复现出来(见探针文件头)。
 * 这一格治的是量出来的**多余重渲**,顺带把玻璃底下每滚一次就重写一遍属性这件事
 * 拿掉;它与那条报障的因果关系**没有证据**,别写成「已修复」。
 */
function ComposerBody({ sessionId, owner }: ComposerProps) {
  const t = useT()
  useEffect(() => {
    if (!sessionId) return
    let disposed = false
    let disconnect: (() => void) | undefined
    void interactionPort().then(port => {
      if (!disposed) disconnect = bindComposerInteractions(sessionId, composerStoreFor(sessionId), port)
    }).catch(() => { /* Connection failures are reported by the platform. */ })
    return () => { disposed = true; disconnect?.() }
  }, [sessionId])
  const drawerKind = useComposerStoreOf(sessionId, (st) => st.drawerKind)
  const mode = useComposerStoreOf(sessionId, (st) => st.mode)
  const askSpec = useComposerStoreOf(sessionId, (st) => st.askSpec)
  const closeDrawer = useComposerStoreOf(sessionId, (st) => st.closeDrawer)
  const toggleModelDrawer = useComposerStoreOf(sessionId, (st) => st.toggleModelDrawer)
  const toggleStripDrawer = useComposerStoreOf(sessionId, (st) => st.toggleStripDrawer)
  // 顶条:登记表里每一条此刻出不出现(判词在 `composer/strips/index.ts`)。
  const stripBars = useComposerStripBars(sessionId)
  const openStrip = isStripDrawer(drawerKind) ? findComposerStrip(drawerKind.id) : undefined
  const addFiles = useComposerStoreOf(sessionId, (st) => st.addFiles)
  const openAsk = useComposerStoreOf(sessionId, (st) => st.openAsk)
  const moveAsk = useComposerStoreOf(sessionId, (st) => st.moveAsk)
  const rejectAsk = useComposerStoreOf(sessionId, (st) => st.rejectAsk)
  const send = useComposerStoreOf(sessionId, (st) => st.send)
  /* 引擎在不在跑 —— 唯一产地在 data/chat-source.ts,这里只是接上订阅。
   * 问的是**这一块面板的收件人**那一条(W5-c-2):分屏里另一格在跑,这一颗
   * 发送键不该跟着换成停止。 */
  const busy = useComposerBusy(sessionId)
  const workdir = useBindWorkdir(sessionId)

  /* ── D2 波一:药丸与读数的三条接线。它们在这一层而不是各自的组件里,理由同
   * 四条 hook 的接线:这个文件做**编排**(谁在场、谁要什么事实),组件只画。
   *
   * W5-c-2:`sessionId` 从前是一句 `expose.currentSessionId` 投影(焦点叶在看
   * 哪条),路线 A 之后它是**叶递下来的 prop** —— 投影答的是「焦点在哪」,
   * 而这块面板要的是「我是谁的」,分屏下两者不是一件事。 */
  // 药丸上写谁:三层事实里推出来的那一个(见 resolveModelSelection)。
  const selection = useCurrentModelSelection(sessionId)
  /* 律③:切模型这一发在飞时,药丸上 `aria-busy`(判据全文见文件头第③表)。 */
  const switchingModel = useAsyncPending(modelMutation, selectKey(sessionId))
  /*
   * 药丸右半那一格档位(09-05 庚)。判据在 `thinkingStateOf`(它照抄发送链),
   * 落到「屏幕上是哪一根档」在 `thinkingRungOf` —— 这一层只把两者接起来。
   * `null` = 这一型不思考 / 目录还没到 → 药丸只写名,不写「· 未知」。
   */
  const thinking = useThinkingState(selection)
  const thinkingRung = thinkingRungOf(thinking)
  /*
   * **agent 会话:药丸与模式粒按 `category` 认领 agent 自报的选项**(A2-c,判词整张表在
   * `composer/agent-claims.ts`)。非 agent 会话 `agentState` 恒为 null(那只 hook 连 RPC
   * 都不发),于是下面三格全落回原路 —— 药丸写模型 id、档位走本地思考态、没有模式粒。
   *
   * agent 会话里本地思考态是空的(它不是一型模型),所以档位那半截只有 agent 报了
   * `thought_level` 才出现;模型名换成 agent 报的那一格的**名字**,没报就照旧写 agent id。
   */
  const agentState = useAcpSessionState(sessionId)
  const agentClaims = useMemo(() => claimsOfState(agentState), [agentState])
  const pillName = agentClaims?.model ? choiceNameOf(agentClaims.model) : selection?.model
  const pillLevel = agentClaims
    ? agentClaims.thought
      ? choiceNameOf(agentClaims.thought)
      : null
    : thinkingRung
      ? thinkingLabel(t, thinkingRung, thinking.levelLabels)
      : null
  const agentMode = agentClaims?.mode ?? null
  const openMeter = useMeterSource((st) => st.open)
  const closeMeter = useMeterSource((st) => st.close)
  const refreshMeter = useMeterSource((st) => st.refresh)

  /*
   * 读数跟着**这一块面板**走(W5-c-3):挂上来 `open` 自己那条,下场 `close`。
   * 那条线从「一格开着哪一条」改成了一张引用账,所以同一条会话开两块面板不会
   * 重复订、也不会互相顶掉;卸载时不还回去,那条账本订阅就永远退不掉。
   */
  useEffect(() => {
    void openMeter(sessionId || null)
    return () => closeMeter(sessionId || null)
  }, [sessionId, openMeter, closeMeter])

  /* 环要画出百分比就得知道**这个模型的窗口多大**,而窗口在 provider 目录里。
   * 所以当前这一家的目录是要拉的 —— 但只拉这一家(抽屉打开时才拉其余的)。
   * 已经拉过的直接返回,所以这个 effect 反复跑不产生往返。 */
  useEffect(() => {
    if (selection?.provider) void ensureCatalog(selection.provider)
  }, [selection?.provider])

  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<ComposerInputHandle | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [meterOpen, setMeterOpen] = useState(false)
  /*
   * 读数卡钉住(10-26):这台后端答得出「上下文明细」时圆环是一颗钮,点一下钉住卡、卡上多一颗「明细」(开聊天右边那条抽屉)。
   * 答不出(旧后端)或还是草稿(没有会话)时圆环照旧只是悬停的把手 —— 判据是数据层交没交那一格,这里没有新旧分支。
   */
  const [meterPinned, setMeterPinned] = useState(false)
  const ringRef = useRef<HTMLButtonElement>(null)
  const canShowDetails = sessionId !== '' && sessionContextBackend().context !== undefined
  useEffect(() => setMeterPinned(false), [sessionId])

  /* 命令表是**两条切线共用的一件事实**(抽屉要拿它筛候选,发送要拿它认命令),
   * 所以合表留在编排点:内置那七条是编译期常量,插件与技能两半由抽屉懒拉进各自的
   * store(技能按 cwd)。四张表的先后在 `mergeCommands` 里排定,不在这里排。 */
  const builtinCommands = useBuiltinCommands()
  const pluginCommands = useCommandsSource((st) => st.pluginCommands)
  const skillCommands = useSkillsSource((st) => st.commands)
  const allCommands = useMemo(
    () =>
      mergeCommands({
        builtin: builtinCommands,
        skill: skillCommands,
        plugin: pluginCommands,
        dev: DEV_COMMANDS,
      }),
    [builtinCommands, skillCommands, pluginCommands],
  )

  /* 切线 D:抽屉里那位打字驱动的住户。它不再收命令表 —— `/` 那个字符下的三种
   * 引用各查各的候选(`references/kinds/{command,skill,plugin}.ts`),而**发送**
   * 那条路仍旧要一张合过的表(下面那句 `useComposerSend`)。 */
  const pick = usePickDrawer({ sessionId, inputRef, drawerKind, openAsk, closeDrawer })

  /* 切线 C:发送的三口。交出来的只有 `doSend` —— 输入框的回车与发送键读同一个它。 */
  const doSend = useComposerSend({ allCommands, sessionId, inputRef, openAsk, closeDrawer, send })

  /*
   * ── 切线 A:Esc 的两段式停止 ──────────────────────────────────────────
   * 「焦点在这块面板里」那个前提 R2 之后**不再是一句判据,而是结构**:
   * `tryStop` 的唯一调用点是下面那句 `onEscape`,而树只在这块面在活动路径上时
   * 才问它(理由整段写在 `useEscStop` 的文件头)。
   */
  const escStop = useEscStop(busy, () => composerSink().abort(sessionId))

  /*
   * ── 切线 B 退役:Esc 三层成了一句 `onEscape` ────────────────────────────
   * 次序一个字没改(ask 拒答 → 收抽屉 → 两段停止),换的是它靠什么成立:从前是
   * 一条 window keydown 监听里的三条分支,现在是这块面在响应链上那一格的
   * `onEscape` —— **答 true = 这一下归我**,由那唯一的派发器代劳 preventDefault
   * 并停止继续往外问。三条都不成立就答 false,这一下原样传给外面的层
   * (§11 拍点 3 的裁定:输入面板先答,轮不到它才是退层链)。
   *
   * `drawerKind` 仍然**当场现读**(`getState()`)而不是订阅:它每敲一个字都在变,
   * 而这只闭包走 `escapeRef`,读到的永远是这一帧的事实(理由与从前那条
   * 「不进依赖表,免得每敲一个字重排一次 window 监听队列」同源)。
   */
  const onEscape = useCallback(() => {
    if (mode === 'ask') {
      rejectAsk()
      return true
    }
    if (composerStoreFor(sessionId).getState().drawerKind) {
      closeDrawer()
      return true
    }
    // 没有任何一层浮着:焦点在这块面板里、且引擎在跑 → 两段式停止。
    return escStop.tryStop()
  }, [mode, sessionId, rejectAsk, closeDrawer, escStop])

  /**
   * 落点:**write 形态是那块可编辑区,ask 形态是自由答案那一格**。
   *
   * 两格不是一件事的两种写法:ask 在场时那块可编辑区整个不可见(`.modeOff`),
   * 把焦点送到一块看不见的东西上,人看到的就是「光标不见了」。而 ask 这一形里
   * 唯一能打字的地方就是「其他」那一行 —— 所以它是那一形的落点。
   * `askFreeRef` 由 `AskForm` 铺(它自己不再写任何 `.focus()`:点记号 = 一句
   * `activate()`,焦点落哪儿由这一格答)。
   */
  const askFreeRef = useRef<HTMLSpanElement>(null)
  const askPanelRef = useRef<HTMLDivElement>(null)
  const restingTarget = useCallback(
    () => (mode === 'ask'
      ? askFreeRef.current ?? askPanelRef.current?.querySelector<HTMLButtonElement>('[data-ask-option]:not(:disabled)') ?? null
      : inputRef.current?.element() ?? null),
    [mode],
  )

  /**
   * **⌘N = 新建会话**(K2,09-12 用户裁定 1)。声明的正本是
   * `FOCUS_SCOPES.composer.answers` 那一行;这里是它的落点。
   *
   * ── 为什么输入框也要答它 ────────────────────────────────────────────────
   * 裁定的原话是「⌘N 跟着焦点走,新建**这一种**内容;焦点不在内容里就不响」。
   * 而人在会话里绝大多数时间焦点就在这格输入框上(§3.5 规则 1:「应用启动时是
   * 主内容,有会话则是它的输入面板」)。W5-c 路线 A 之后输入框**在叶里**了,
   * 作用域树上它是内容层底下的一格,所以叶那一族的 ⌘T / ⌘W 由外面那一层接、
   * 这一格答 ⌘N —— 层次对了,而这一句的落点一个字没动。
   *
   * 走的是与总览那一格**同一只** action(`newSessionInCurrentProject`:落在当前
   * 会话所属的项目下,摆法按 `sessions.openMode`)—— 一件事一个产地。
   */
  const composerCommands = useMemo(
    () => ({
      'content.new': () => {
        void useExposeStore.getState().newSessionInCurrentProject()
      },
    }),
    [],
  )

  /* ── 点 composer 外面:瞬态抽屉(模型)一律关,选没选都关 ────────────────
   * 只关模型:files / commands 由输入驱动,状态抽屉是人主动开的,都不该被一次
   * 别处的点击收走。
   *
   * 09-01 批 4:这一段从手写迁进 `ui/float` 的 `useFloatDismiss` —— 它就是那件
   * 原语说的「点外关」,判据(点没点在我这块面里)与 Menu / Popover 逐字相同。
   * `outside: 'capture'` —— 照旧走捕获阶段,免得被别处的 stopPropagation 挡住
   * (Select / Tabs / FloatWindow / AgentChip 各有一句 onPointerDown 掐断,
   * React 合成事件那一下会连原生冒泡一起停)。
   *
   * 从前这里还有一格 `escape: false`(「这块面的 Esc 是自己那三层,不许原语插
   * 一脚」)。09-02 R1 之后**原语里已经没有 Esc 那一半了** —— 它归响应链,而
   * composer 本批还没接树(R2),所以它自己那三层照旧由 `useComposerKeys` 的
   * window 监听接。那格 prop 随着浮层栈一起退役,语义一个字没变。 */
  useFloatDismiss(panelRef, closeDrawer, drawerKind === 'model', { outside: 'capture' })

  /*
   * ── **一条会话一份草稿**(W7-t / B2,判词整段在 `composer/drafts.ts`)────────
   *
   * W7-t/B2 那时这块面板只有一只(路线 B:它在 `.center` 上、不进树),而屏幕上
   * 会话有好几条 —— 下场是真机读数第 79 条:在 A 里打的字跟着切标签跑到 B 里,
   * 再打一句就把 A 的稿顶掉了。修法与 W5-a 同一条路:**状态按 sessionId 分家**。
   *
   * W5-c 路线 A 之后**一片叶一块面板**,`sessionId` 是 prop 且一格叶一辈子不变
   * (换会话 = 换 refId = 这一格重挂),所以下面这两只 layout effect 在生产上
   * 只剩「挂载铺稿 / 卸载存稿」两条边。**它们照旧按 `sessionId` 变化写**,不是
   * 冗余:那是这条接线的判据本身(换收件人就先存旧的再铺新的),写成「只在挂卸
   * 时做」等于把一条结论钉死成一次时机。
   *
   * 三件事写在这一段里:
   *  · **`useLayoutEffect`**:铺稿要排在这一帧绘制**之前**,不然切标签会先闪一帧
   *    上一条会话的字。它的 cleanup 也因此排在 `revokeAllAttachments` 那条
   *    passive cleanup **之前** —— 整台壳下场时稿先存走(附件跟着进表),
   *    那一口才不会把刚存走的 URL 销掉;
   *  · **先存旧的、再铺新的**,两件在同一拍里做完;
   *  · 附件那半边走 store 的 `setState`(它是这块面板的状态产地),
   *    `attachments` / `attOpen` 两格一起搬 —— 摞开着与摞里有什么是同一件事的两半。
   *
   * `sessionId` 是**这一格叶自己的会话**(W5-c),所以「切一格会话标签」与
   * 「从列表里换一条会话」在这一层根本不是事件:前者换的是哪一块面板在屏上,
   * 后者换的是那一格的 refId(于是这一格重挂)。两条路都不需要这里接一遍。
   */
  const shown = useRef<string | null>(null)
  /*
   * **「此刻这块面板的一份稿」只有一个说法**(09-06 审查):存稿有两处
   * (换会话时存旧的 / 卸载时存当下那份),两处各拼一遍 `{ html, attachments,
   * attOpen }` 的下场是草稿再多一格字段就要改两处 —— 而漏改的那一处不会报错,
   * 只会悄悄丢掉那一格。这只闭包因此是**唯一产地**:它读的是这块面板此刻的
   * 两个真相(可编辑区的 HTML、store 里的附件),不带任何时机的判断。
   */
  const snapshotDraft = useCallback((at: string): ComposerDraft => {
    const live = composerStoreFor(at).getState()
    return {
      html: inputRef.current?.html() ?? '',
      attachments: live.attachments,
      attOpen: live.attOpen,
    }
  }, [])
  useLayoutEffect(() => {
    const prev = shown.current
    if (prev === sessionId) return
    if (prev !== null) saveComposerDraft(prev, snapshotDraft(prev))
    const next = readComposerDraft(sessionId)
    inputRef.current?.restore(next.html)
    /* `ComposerState.attachments` 是可变数组,草稿表里那份是 readonly ——
     * 交出去的是**一份拷贝**,于是表里那份不会被这块面板后面的增删改到。 */
    composerStoreFor(sessionId).setState({ attachments: [...next.attachments], attOpen: next.attOpen })
    shown.current = sessionId
  }, [sessionId, snapshotDraft])
  useLayoutEffect(
    () => () => {
      const at = shown.current
      if (at === null) return
      saveComposerDraft(at, snapshotDraft(at))
      /* 存走之后本地这一份就不是「还挂着的」了 —— 交给下面那口销的只该是
       * 真的没人要的。附件的 URL 此刻活在草稿表里,由 `dropComposerDraft` 销。 */
      composerStoreFor(at).setState({ attachments: [], attOpen: false })
    },
    [snapshotDraft],
  )

  // 整块面板下场时把还挂着的缩略图 URL 销掉(造它的是 store,所以销也调 store 那口)。
  useEffect(() => () => revokeAllAttachments(sessionId), [sessionId])

  /*
   * **外面往输入框里落一枚引用**的那条缝(B3-b;判词整段在 `composer/references.ts`)。
   * 登记在这里而不是在 store 里,是因为落点是**这块可编辑区的 DOM**(chip 是真节点),
   * 而摸得着它的只有这只句柄。登记与撤销都由这只 effect 管 —— 一处开一处关。
   */
  useEffect(
    () =>
      configureComposerReferenceSink(sessionId, (reference) => {
        inputRef.current?.appendReference(reference.kindId, reference.ref)
      }),
    [sessionId],
  )

  /* ── 拖拽落区 = 整块面板 ──────────────────────────────────────────────── */
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const list = transferFiles(e.dataTransfer)
    if (list.length) {
      e.stopPropagation()
      addFiles(list)
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (mode !== 'write' || e.defaultPrevented) return
    const files = transferFiles(e.clipboardData)
    if (!files.length) return
    // Finder also supplies the filenames as text; consume the file paste once.
    e.preventDefault()
    e.stopPropagation()
    addFiles(files)
  }

  return (
    /* 这块面板的收件人**下发给整棵子树**(`ComposerSessionContext`):模型抽屉 /
     * 附件摞 / ask 表 / 候选列表都要读它,而它们之间没有一件会用别的会话 ——
     * 一路 prop 传下去只是把同一格事实抄五遍(判词在 `composer/session-context.ts`)。 */
    <ComposerSessionContext.Provider value={sessionId}>
    <FocusScope
      scope="composer"
      owner={owner}
      rootRef={panelRef}
      restingTarget={restingTarget}
      onEscape={onEscape}
      commands={composerCommands}
    >
      {({ scopeProps }) => (
    <div className={s.wrap}>
      <div className={s.anchor}>
        <MeterCard open={meterOpen && !meterPinned} />
        {meterPinned && (
          <MeterPop
            ringRef={ringRef}
            onClose={() => setMeterPinned(false)}
            onDetails={() => {
              setMeterPinned(false)
              openSessionContext(sessionId)
            }}
          />
        )}
        <AttachmentStack />

        {/*
          * ── ask 的 ← → 是**行内结构键**,所以它挂在作用域根上 ─────────────
          * 结构键不进任何表(快捷键三层的第三层),它们是这套形态语法本身;
          * 而「翻到上一题 / 下一题」正是 ask 这一形里的结构导航。判据一个字没改:
          * ask 在场、且焦点不在任何输入面里(写字的人按方向键是在移动光标)——
          * 只是「焦点在哪儿」从 `document.activeElement` 换成了这一下按键的 target
          * (真机上两者恒等,而后者不必去问一个全局)。
          */}
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
          * 规则拦的是「给死元素装交互却不给焦点」——这块面的焦点在里面那些真控件上
          * (输入框 / 药丸 / 发送键),这里挂的是**容器级手势**的委托,
          * 与 `search/components/SearchPanel` 那一处同判例。 */}
        <div
          {...scopeProps}
          className={dragging ? `${s.panel} ${s.dragging}` : s.panel}
          /* 文本载体:里面那块 contentEditable 落焦时,环与 accent 边线画在这块
           * 看得见的面板上(配方 tokens 四格 / 规则 styles/global.css)。 */
          data-focus-ring="text"
          /* 玻璃那块面自己的把手 —— `gate:chat-follow` 要量它的矩形与它此刻
           * 透不透明(§5.6)。`data-testid` 恒定,门按位置找它、不按状态找。 */
          data-testid="composer-panel"
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (mode !== 'ask') return
            if (e.target instanceof Element && isTypingTarget(e.target)) return
            if (e.key === 'ArrowLeft') {
              e.preventDefault()
              moveAsk(-1)
            }
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              moveAsk(1)
            }
          }}
        >
          {/*
            * 抽屉:一个槽,四种住户,内容按 kind 换。
            *
            * ── 09-16 并入面板(正本 docs/composer-unified-drawer-2026-09-16.md)──
            * 用户报「弹出来的抽屉像一个独立的外层;焦点环只围面板、上沿被磨平」。
            * 抽屉从「面板上方的另一块」改回**面板自己的第一格**:外框、圆角、描边、
            * 阴影、焦点环只有 `.panel` 一份,开不开抽屉都不变,面板往上长。
            * 09-12 买下的两件照旧成立:高度一帧到位(没有高度过渡),正文不被推
            * —— 后者靠 `data-composer-rest` 那格:`--composer-h` 量的是静止部分,
            * 不是整块面板(`content/kinds/session.tsx` 的 `useComposerGeometry`)。
            * DOM 上它仍是 `.panel` 的孩子,响应链作用域 / `useFloatDismiss` 的
            * 「外面」一个字不改。
            *
            * `drawerFixed` 只挂给**打字驱动**的两位住户(`pick.picking`):它们的
            * 内容逐字在变,所以要一个不变的框(用户:「直接看到一个固定长度、
            * 固定宽度的最终结果」)。模型 / 执行状态是人主动开的、内容不随打字变,
            * 高照旧由内容定。
            */}
          <div
            className={[s.drawer, drawerKind ? s.drawerOpen : '', pick.picking ? s.drawerFixed : '']
              .filter(Boolean)
              .join(' ')}
            data-testid="composer-drawer"
          >
            <div className={s.drawerBody}>
              {pick.picking && (
                <DrawerPickList
                  view={pick.view}
                  index={pick.index}
                  rowRef={pick.rowRef}
                  onPick={pick.applyPick}
                />
              )}
              {drawerKind === 'model' && <DrawerModelPicker />}
              {openStrip && <openStrip.Drawer sessionId={sessionId} />}
            </div>
          </div>

          {/* 静止部分:抽屉以下的一切。`data-composer-rest` 是会话叶量
              `--composer-h` 的那一格(几何契约,判词在 `useComposerGeometry`)。 */}
          <div className={s.rest} data-composer-rest="">
          {stripBars.map(({ strip, bar }) => bar && (
            <StripBar
              key={strip.id}
              bar={bar}
              open={openStrip === strip}
              onToggle={() => toggleStripDrawer(strip.id)}
            />
          ))}

          <div className={s.bodyRow}>
            <div className={mode === 'write' ? s.mode : `${s.mode} ${s.modeOff}`}>
              <div className={s.writeRow}>
                <ComposerInput
                  apiRef={inputRef}
                  placeholder={t(escStop.armed ? 'composer.escStopHint' : 'composer.placeholder')}
                  picking={pick.picking}
                  onToken={pick.onToken}
                  // 组字期间先不报 token 是数据层那一侧自述的(新后端认拼音;旧那一侧与从前逐字相同)。
                  quietWhileComposing={mentionsWaitForComposition()}
                  onMove={(delta) => pick.move(delta)}
                  onPick={() => pick.applyPick(pick.index)}
                  onEscape={closeDrawer}
                  onSend={doSend}
                  /*
                   * **框里此刻这行字跟着每一次改动落盘**(2026-11-27 用户报障:
                   * 热更时打到一半的字没了)。上面那两条 layout effect 只在
                   * 「正常拆掉」时存稿,而 dev 的整页 reload / Electron 重启
                   * 一帧卸载都不跑 —— 判词写在 `composer/drafts.ts` 文件头。
                   *
                   * 走 `LIVE` 那一口而不是 `saveComposerDraft`:整份稿里挂着附件
                   * 的对象 URL(出了这扇窗就是死链),这一格只救字。
                   */
                  onDraftChange={() => saveComposerDraftText(sessionId, inputRef.current?.html() ?? '')}
                />

                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  className={s.hiddenFile}
                  tabIndex={-1}
                  onChange={(e) => {
                    addFiles(Array.from(e.target.files ?? []))
                    e.target.value = ''
                  }}
                />

                {/*
                  * ── 下行 = 工具行(09-03 用户拍板 B:本体行改两行)────────────────
                  * 报障两条同一个根:①窄档里模型药丸在连字符处折成两行;②输入面多行时
                  * 回形针 / 药丸 / 圆环悬在输入面的竖中线上、发送键沉在底部。病根是
                  * **四件与文本同行** —— 单行沉底只治第二条的症状,第一条照旧。
                  * 所以输入面独占上行撑满,四件退到自己的一行:左边回形针 + 药丸,
                  * 右边圆环 + 发送。四件的 DOM 顺序 / aria-label / data-testid /
                  * data-mode / onClick 一个字没动 —— 挪的是行,不是身份。
                  */}
                <div className={s.toolRow}>
                  <div className={s.toolsLeft}>
                    {/* 回形针消费 `ui/IconButton`(sm 档 22×22,图标 14px —— 与从前
                      * 「--sp-1 内边距 + --composer-attach-icon」逐像素相同)。
                      * 本地那条 `.toolBtn:hover`(只换字色、不换底)是 `icon-button-hover`
                      * 门唯一那条命中,随这次迁移一起删 —— 配方从此只有库件一个产地。 */}
                    <IconButton
                      icon={PaperclipIcon}
                      className={s.toolBtn}
                      label={t('composer.attach')}
                      onClick={() => fileRef.current?.click()}
                    />

                    {/*
                      * 工作目录:绑了就是「文件夹图标 + 目录名」一枚丸,没绑就是一颗图标钮
                      * (提示「选择工作目录」)。丸**不弯腰**:这一行唯一可缩的件是模型药丸
                      * (挤压律一),所以名字由 `--composer-dir-max` 封顶、在丸里截断,
                      * 完整路径在 Tooltip 与读屏名里。点它走全壳唯一那一口「挑一个目录」
                      * (系统对话框优先),挑到了就给这条会话换目录。没有会话不画。
                      */}
                    {sessionId && workdir.cwd && (
                      <Tooltip content={t('composer.workdir', { path: workdir.cwd })}>
                        {/* 结构件(裸钮三类判第③类):带字的图标钮,皮肤在 `.dirChip`。 */}
                        <ButtonBase
                          className={s.dirChip}
                          aria-label={t('composer.workdir', { path: workdir.cwd })}
                          aria-busy={workdir.pending}
                          disabled={workdir.pending}
                          data-testid="composer-workdir"
                          onClick={workdir.pick}
                        >
                          <FolderIcon className={s.dirChipIcon} strokeWidth={1.75} aria-hidden="true" />
                          <span className={s.dirChipLabel}>{baseNameOf(workdir.cwd) || workdir.cwd}</span>
                        </ButtonBase>
                      </Tooltip>
                    )}
                    {/* 没有工作目录、连着的后端又不许后补(新后端的聊天会话)时不画:点了也换不成。 */}
                    {sessionId && !workdir.cwd && workdir.canPick && (
                      <IconButton
                        icon={FolderIcon}
                        className={s.toolBtn}
                        label={t('composer.workdirUnset')}
                        aria-busy={workdir.pending}
                        disabled={workdir.pending}
                        testId="composer-workdir"
                        onClick={workdir.pick}
                      />
                    )}

                    {/*
                      * 三层事实都答不上来时药丸写的是「选择模型」——**不拿目录里
                      * 第一家第一型去顶**(SessionSummary.model 早就定下的口径)。
                      */}
                    {/* 药丸是结构件(裸钮三类判第③类):描边丸形是这块面自己的语汇,
                      * 所以只接 `ui/ButtonBase` 清 UA,`.modelPill` 皮肤一个像素不动。 */}
                    <ButtonBase
                      className={s.modelPill}
                      /*
                       * 无障碍名要**跟屏幕上一样多**:药丸右半画着档字,只念模型名
                       * 等于让读屏的人听不到「此刻想得多深」。所以有档时换一条带
                       * level 的话,那个词就是 `THINKING_LABEL_KEY` 里屏幕上那一个;
                       * 不思考的型没有档可念,仍走原来那条(不念「思考 无」)。
                       */
                      aria-label={
                        selection
                          ? pillLevel
                            ? t('composer.modelWithThinking', { name: pillName ?? '', level: pillLevel })
                            : t('composer.model', { name: pillName ?? '' })
                          : t('composer.modelUnset')
                      }
                      aria-expanded={drawerKind === 'model'}
                      aria-busy={switchingModel}
                      onClick={toggleModelDrawer}
                      data-testid="composer-model-pill"
                    >
                      {/* 文字必须自成一块:`text-overflow: ellipsis` 只作用于**块级容器里的
                        * 行内文本**,写在这枚 inline-flex 钮身上是空话。截断的产地因此是
                        * `.modelPillLabel`,药丸自己只负责「永不折行」那一半。 */}
                      <span className={s.modelPillLabel}>
                        {selection ? pillName : t('composer.modelUnset')}
                      </span>
                      {/*
                        * 「GPT-5.5 · 高」的后半截。它是**不弯腰的那一件**:名字长了截断
                        * 名字(律一 —— 一行恰有一个弯腰件),档位这两个字一直看得见,
                        * 否则「此刻想得多深」会先于模型名消失。这一型不思考就整块不画,
                        * 不留一个孤零零的间隔点。
                        */}
                      {pillLevel && <span className={s.modelPillLevel}>{pillLevel}</span>}
                      <ChevronDown className={s.pillChev} strokeWidth={2} aria-hidden="true" />
                    </ButtonBase>

                    {/* 权限药丸(10-26):这条会话动手之前先不先问你。这台后端没有这只开关时它自己什么都不画
                        (三张状态表在它自己的文件头)。 */}
                    <PermissionPill sessionId={sessionId} />

                    {/*
                      * **模式粒**(A2-c):agent 会话里、agent 报了模式才出现。它是药丸的
                      * 兄弟,不是药丸的一截 —— 模型会截断,模式这一两个字要一直看得见,
                      * 所以它不弯腰(`flex: none`,名字过长在粒里截断,全名在 Tooltip)。
                      * 点它开的是**同一只**模型抽屉:改模式那一格在右卡第一行,这块面板
                      * 仍然只有一个抽屉槽、零浮层菜单(文件头那条形态学)。改不了的模式
                      * (agent 只报了 `modes`)照样可点 —— 右卡那一行说清楚为什么改不了。
                      */}
                    {agentMode && (
                      <Tooltip
                        content={t(agentMode.settable ? 'composer.agentModeTip' : 'composer.agentModeReadonlyTip', {
                          name: agentMode.name,
                        })}
                      >
                        <ButtonBase
                          className={s.modePill}
                          aria-label={t('composer.agentMode', { name: agentMode.name })}
                          aria-expanded={drawerKind === 'model'}
                          data-mode-settable={agentMode.settable ? 'true' : 'false'}
                          data-testid="composer-mode-pill"
                          onClick={toggleModelDrawer}
                        >
                          <span className={s.modelPillLabel}>{agentMode.name}</span>
                        </ButtonBase>
                      </Tooltip>
                    )}
                  </div>

                  <div className={s.toolsRight}>
                    {/* 开卡的那一眼要是最新的:悬停 / 聚焦时顺手再拉一次读数
                        (Vue 壳 InputBox 的同一判例)。没有会话时 refresh 是恒等。 */}
                    <ContextRing
                      onEnter={() => {
                        setMeterOpen(true)
                        void refreshMeter(sessionId)
                      }}
                      onLeave={() => setMeterOpen(false)}
                      onPress={canShowDetails ? () => setMeterPinned((pinned) => !pinned) : undefined}
                      pressed={meterPinned}
                      ringRef={ringRef}
                    />

                    {/*
                     * 一颗按钮两副面孔:闲时发送(↑),忙时停止(■)。
                     *
                     * **不是两颗按钮**,理由是手感:发送键的位置是肌肉记忆里的一个点,
                     * 在旁边再长一颗停止键会让那个点在两种状态下指向不同的东西。
                     * `data-testid` 因此**恒定**(门按位置找它,不按状态找),
                     * 状态挂在 `data-mode` 上 —— 那才是「它此刻是哪副面孔」的产地。
                     *
                     * ── 09-01 批 3.5 的裁定:**签名件走 `ui/ButtonBase`** ────────
                     * 批 3 在这里当场停,报的缺口是「IconButton 不透传」。缺口这批补上了
                     * (IconButton 现在摊 ButtonHTMLAttributes),但**这一处仍然不迁
                     * IconButton** —— 编排拍定:发送键是 accent **实底圆**的签名件,
                     * 而 `ui/IconButton` 是「檐上那种钮」,无边框、无实底、只换字色。
                     * 把实底主色塞进 IconButton 等于给它长一整个实底家族,那件立件的
                     * 前提(配方单一)当场没了。所以走裸钮三类判第③类:
                     * **结构性交互件 → `ui/ButtonBase`**(只清 UA,一个像素都不画),
                     * 皮肤 `.sendBtn` 原样留在本地当签名件皮肤。
                     * `data-mode` / `aria-label` / `onClick` 经 ButtonBase 原样透传,
                     * `type='button'` 是它的默认档,所以这里不必再写一遍。
                     */}
                    <ButtonBase
                      className={s.sendBtn}
                      /* 这颗钮的底是强调色,环得换一档才看得见(同 ui/Button 的 primary)。 */
                      data-focus-ring-tone="on-accent"
                      aria-label={busy ? t('composer.stop') : t('composer.send')}
                      data-testid="composer-send"
                      data-mode={busy ? 'stop' : 'send'}
                      onClick={() => {
                        if (busy) {
                          composerSink().abort(sessionId)
                          return
                        }
                        /*
                         * **段与它的投影一起交**(09-14):乐观气泡画的是段、发出去的
                         * 是那句话,两者必须来自同一次读取 —— 回车那条路在
                         * `ComposerInput` 里也是这么读的(两口读同一份草稿)。
                         */
                        const segments = inputRef.current?.segments() ?? []
                        doSend(inputRef.current?.text() ?? '', segments)
                      }}
                    >
                      {busy ? (
                        <StopIcon
                          className={s.sendIcon}
                          strokeWidth={2.4}
                          fill="currentColor"
                          aria-hidden="true"
                        />
                      ) : (
                        <SendIcon className={s.sendIcon} strokeWidth={2.4} aria-hidden="true" />
                      )}
                    </ButtonBase>
                  </div>
                </div>
              </div>
            </div>

            {/* ask 形态:本体的另一副样子,不是抽屉里的一块内容。 */}
            <div ref={askPanelRef} className={mode === 'ask' ? s.mode : `${s.mode} ${s.modeOff}`}>
              {askSpec && <AskForm spec={askSpec} freeRef={askFreeRef} />}
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
      )}
    </FocusScope>
    </ComposerSessionContext.Provider>
  )
}

/**
 * 出口。判词整段写在 `ComposerBody` 头上;`displayName` 写出来是为了 React
 * DevTools 与测试里的名字仍旧是「Composer」—— memo 包一层不该让它改名。
 */
export const Composer = memo(ComposerBody)
Composer.displayName = 'Composer'
