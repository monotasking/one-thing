import type { PresentedResource } from '@shared/events/session-commands'
import type { PermissionResponse } from '@shared/ipc/permissions'
import type { StoreApi } from 'zustand/vanilla'
import type { OverlayEntry } from './chat-fold'
import type { LedgerNotice, ProjectedMessage } from './chat-view-types'
import type { ResolvedSegment } from '../references/segment'
import type { PermissionAsk } from './permission-ask'
import type { PageResultReference } from './page-results'

/**
 * **聊天数据机器的接缝**(S4-b 笔 1;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.3)。
 *
 * 聊天区的数据分三层:注册表(`chat-source.ts`:谁活着、停靠池、对外的 hooks)、
 * 一条会话一台的数据机器、把后端推送分给机器的那一段。后两层跟着后端走 —— 旧后端一套
 * (`chat-machine-legacy.ts` + `chat-backend-legacy.ts`),新后端一套(笔 2 起,`data/next/`);
 * 注册表与消费者只认这只文件里的形状:
 *
 *  · `ChatSourceState` / `ChatSource` —— 一台机器交出什么。两套机器交同一份,
 *    所以组件里没有「新后端时怎样」的分支;
 *  · `ChatBackend` —— 一套实现交出什么:造一台机器(`createMachine`),以及把推送分给
 *    **自己造的**机器(`attach`)。进料口(旧机器的 `handleEvent` / `handleStream` /
 *    `handleReconnect`)是各实现内部的事,不在 `ChatSource` 上;
 *  · `ChatRoster` / `ChatRegistryHooks` —— 注册表交给实现的两样东西:收件人表,
 *    与每台机器要回头找注册表办的几件事。
 *
 * `ChatSourceState` 与 `selectEngineBusy` 从 `chat-source.ts` 原样搬来(两套机器都要读它们,
 * 留在注册表那只文件里机器就得 import 注册表);`chat-source.ts` 照旧把它们转交出去,
 * 消费者的 import 一行不改。用哪套实现由调用方经 `backends.ts` 挑。
 */

export type ChatSourceStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ChatSourceState {
  /** 这台机器看的那条会话;空串 = 还没有(空会话那一台恒 idle)。 */
  sessionId: string
  status: ChatSourceStatus
  /** 失败时那句人话(照抄后端说的);成功后清空。 */
  error?: string
  /** 屏幕上那棵树:折叠产物 + 活尾巴 + overlay,一份现成的。 */
  messages: ProjectedMessage[]
  /** 正在生成的那条助手消息 id;undefined = 此刻没有在跑的 run。 */
  activeMessageId?: string
  /** overlay 车道:待送出 / 送不出去的消息,加本地提示。 */
  overlay: OverlayEntry[]
  /**
   * **别的会话推到这条会话账本里的通知**(新后端的 `notice/posted`,S4-b 笔 6b):按 seq 排好,每条说清排在哪条消息
   * 之前,聊天区照这一格把它们摆成系统行。旧后端没有这件事 —— 缺席 = 一条都没有(旧机器不写这一格)。
   */
  ledgerNotices?: readonly LedgerNotice[]
  /**
   * **审批车道**:此刻挂在这条会话上的权限卡,按 `toolCallId` 对齐
   * (为什么它不长在折叠产物的 toolCall 上,写在 `data/permission-ask.ts` 头上)。
   *
   * 两个进料口,一条纪律(**写就地更新,重拉对账**):活事件
   * (`permission:request` / `queued` / `settled` / `timeout`)就地改这一格;
   * 每一次起底与每一次缺号重折之后,`permission.getPending` 整份对一次账 ——
   * 冷载与断线补发都会让壳错过那条活事件,而漏掉一张卡的样子是「工具永远停在
   * 执行中、引擎在那头一直等」。
   */
  permissions: Readonly<Record<string, PermissionAsk>>
  /**
   * **「自己刚发出去一条」的那一拍**(C1 §5.1「发送」那一格的产地)。
   *
   * 一个只增不减的号,不是一条消息、不是一个布尔。跟随状态机要的是**事件**
   * (「这一下是发送」),而 store 里能放的只有状态 —— 单调号是这两者之间那座
   * 唯一不撒谎的桥:订阅方比对号变没变就知道「刚刚发生了一次」,不必去猜
   * (拿 `messages.length` 的差当发送是猜:重折、账本追上来、overlay 认领,
   * 三条路都会让长度变,而它们一条都不是「我按了发送」)。
   *
   * **按实例单调**(W5-a):它数的是「这台机器交出去过多少条」。做成全进程一个
   * 号会让 A 会话发一条把 B 会话的跟随状态机也推一下 —— 那正是这个号最不该
   * 撒的谎(反证:`chat-follow` 那几条既有用例当场红)。
   */
  sentTick: number
  /**
   * **正在生成的那条消息上一次收到 delta 的时刻**(§6.6)。
   *
   * 与 `messages` 同一次 `set` 写出去 —— 也就是说它跟着按帧合并的推屏走,
   * 每条 delta 各推一次 store 那种事不会发生(那正是这个文件把活折留在实例上、
   * 不塞进 store 的理由)。没有在跑的 run、或者这一轮一个 delta 都还没到时是
   * `undefined`:调用方该退到 `run/start` 的时刻,而不是拿 0 当「刚刚」。
   *
   * **它说的是「模型又吐了一段」,不是「这一轮还活着」**(2026-09-09 分家):
   * 唯一的消费者是跟随状态机那一拍「回复到了」(`ChatStream` 的 `useFollowBottom`)
   * —— 工具跑着不该点亮跟随丸的那张脸。「还活着吗」由下面的 `lastActivityAt` 答。
   */
  lastDeltaAt?: number
  /**
   * **这一轮最近一次有东西到达的时刻**(2026-09-09 立,活性读数的产地)。
   *
   * ── 为什么它与 `lastDeltaAt` 是两格 ──────────────────────────────────────
   * 事故:真店会话 fe5261d9 的一轮里模型不到 1 秒就发了工具调用,bash 跑了 7 秒、
   * 卡片一直在刷输出,读数行却说「已 7.0s 没有新内容」—— 因为那一格只认三种文字
   * delta,工具执行期间到达的东西一件都不算。用户裁定:**工具进度计入活性**。
   * 但「回复到了」那一拍不能跟着改语义(工具跑着不是模型又说了话),所以不是把
   * `lastDeltaAt` 放宽,而是另立这一格:两件事实,各有各的唯一消费者。
   *
   * 算数的四类来源(全部经 `markActivity` 这一只帮手写):三种裸 delta ∪
   * `tool-progress` 快照 ∪ 活 run 的工具账本事件 ∪ `tool:input-start`。
   *
   * 其余与 `lastDeltaAt` 逐字相同:跟着按帧合并的推屏走;不是此刻活消息的就交
   * `undefined`(调用方退到 `run/start` 的时刻,而不是拿 0 当「刚刚」)。
   */
  lastActivityAt?: number
  /**
   * **「我发出去一条重试,还没见回音」**(2026-09-08 立)。
   *
   * ── 为什么它是一格事实,不是派生量 ──────────────────────────────────────
   * 这台机器身上别的忙态(`selectEngineBusy`)全是派生的,判据在账本上 —— 而这一格
   * 恰恰说的是「账本上**还什么都没有**」:命令已经离开壳、core 也收下了(`success`),
   * 但账本上既没有新的 `run/start`、也没有任何一条 `stream:error`。这段真空**没有任何
   * 账本事实可以推导它**,所以它只能是一格自己记的账。
   *
   * 事故背书:会话 ef079fd7 一条请求发出去 129 秒一个字节没回,用户连点了十几次重试,
   * 每一下都变成一条 core 当场答 `success` 的命令 —— 而引擎要么在忙、要么目标消息已被
   * 上一次重试删掉,只回一条 `stream:error`,壳这边零反馈。
   *
   * 三条清闩路写在 `regenerate` 的注里,`RETRY_SETTLE_MS` 是其中的保险丝。
   */
  retryPending?: { messageId: string; at: number }
  /**
   * **已装载那一页之上还有没有更早的消息**(工单 5 ⑥)。
   *
   * 产地是页那条读法的 `hasMoreBefore`,不是「消息够不够多」—— 后者答不出这个
   * 问题(一条 400 条的会话,本地手里那 24 条与「上面还有」是两件事)。
   * 走整份账本那条老路时恒 `false`:那一次手里就是全部。
   */
  hasMoreBefore: boolean
  /**
   * **正在取上一页**。列表顶端那一行读数照它换措辞(**禁 spinner** —— 列表/卡的
   * 加载态用文字,规范禁令第一条)。
   */
  loadingOlder: boolean
  /**
   * **又往前接了一页**(单调号)。与 `sentTick` 同族:订阅方要的是「刚刚发生了
   * 一次 prepend」这件**事**,而 store 里只放得下状态。`ChatStream` 拿它当那一格
   * 扩窗补偿的触发沿 —— 拿 `messages.length` 的差去猜是猜(账本追上来、overlay
   * 认领、重折三条路都会让长度变)。
   */
  olderTick: number
  /**
   * **大结果此刻取到哪一步**,键与页里那张侧表同源(`pageResultKey`)。
   *
   * 只有两档在表上:`'loading'`(在飞)与 `'failed'`(读不到)。**取成功的那一格
   * 不在这里** —— 它落在消息本身上(就地换掉那一格),而「已拉」这件事在屏幕上
   * 的形状就是那段正文出现了。存两份迟早分叉(与 `selectEngineBusy` 那条同判)。
   */
  toolResults: Readonly<Record<string, 'loading' | 'failed'>>

  /**
   * **换「当前会话」**(兼容口,不是这台机器的方法)。
   *
   * W5-a 之前它是「这台单例掉头去看另一条会话」;现在一条会话一台机器,掉头这件事
   * 不存在了 —— 留下的这一口说的是**注册表的 `current` 槽换人**(顺带把那条会话的
   * 机器起起来)。它对同一条会话仍然幂等。今天唯一的真实调用点是
   * `expose/store.newSession`(建完会话紧接着要发第一句话,等不了 React 那一帧),
   * W5-b 把 `current` 换成焦点叶投影时这一口跟着退役。
   */
  open: (sessionId: string) => Promise<void>
  /** 发一条消息。返回 false = 没有正文也没有文件,压根没离开输入框。 */
  send: (
    text: string,
    attachments?: number,
    /**
     * 这句话的**段**(09-14,所见即所发)。它与那一格乐观 entry 是同一次 `set`
     * 的两半:屏幕上画的是段,交出去的是它的投影 `text`。缺席 = 没有段可言
     * (非输入框那几条路),画的那一头照旧切 `text`。
     */
    segments?: readonly ResolvedSegment[],
    files?: readonly File[],
    /** 这一轮摆在助手面前的资源(`references/presented.ts` 现读的那一份)。 */
    presented?: readonly PresentedResource[],
  ) => boolean
  /** 中止正在跑的那一轮。没有在跑的轮次时是**恒等**(不发命令、不报错)。 */
  abort: () => void
  /** 重试一条失败的 pending。 */
  retry: (entryId: string) => void
  /**
   * 重跑一条**已经落账的助手消息**(消息动作行的「重试」)。
   *
   * 与上面那个 `retry` 是两件事,名字因此不同:`retry` 修的是「这句话没交出去」
   * (overlay 车道,还没进账本),这一条说的是「这条回答我不满意,再跑一次」
   * —— 消息在账本上好好的,重跑由引擎负责。
   *
   * 返回 `true` = 这一下真的交出去了(命令离开了壳)。`false` 的两种意思都是
   * 「被闸挡住了,一个字节都没发」:引擎在跑,或者上一条重试还没见回音。
   */
  regenerate: (messageId: string) => boolean
  /**
   * **这条会话不许重试**(新后端:带渠道的会话 —— 接微信这类 IM 的 —— 不支持重试与开分支,U57 ②)。在场且为真时
   * 动作行不画「重试」。旧后端缺席 = 照旧画。
   */
  retryHidden?: boolean
  /**
   * **换一条分支看**(新后端的分支,S4-b 笔 7;分了叉的用户消息下那颗「‹ 2 / 3 ›」的落点)。点下去的那一帧屏幕就换成
   * 那条分支,本机记住它。旧后端没有分支,缺席。
   */
  showBranch?: (branchId: string) => void
  /**
   * **改了再发**(新后端,10-26):这条用户消息换成 `text`、从它之前那条重新来 —— 开一条新分支、往新分支发改过的话,屏幕换到
   * 新分支(原来那条留在原分支上,「‹ 1 / 2 ›」切得回去)。答 true = 分支开成了、话交出去了;false = 被闸挡住或后端拒了(已说过)。
   * 旧后端没有分支,缺席 —— 用户消息上不画「编辑」。
   */
  editMessage?: (messageId: string, text: string) => Promise<boolean>
  /**
   * **换几个模型对比**(新后端装着「分叉对比模型」扩展时,10-26):这一句交给 `models` 里每个模型各答一遍,每家一条分支(从它之前
   * 那条开),答完再写一段对比。答 true = 起成了;false = 被闸挡住或后端拒了(已说过)。缺席 = 这台后端没有这件事。
   */
  compareModels?: (messageId: string, models: readonly { providerId: string; modelId: string }[]) => Promise<boolean>
  /**
   * 答一张权限卡。`decision` 的五档与 `Permission.Response` 逐字同形。
   *
   * 三条纪律,每条都有出处:
   *  1. **发出去之前先把卡置成「已答」**(交互稳定律③:异步动作必有进行中反馈)。
   *     卡上那一排键当场变成一句「已允许 / 已拒绝」,连点第二下点不着;
   *  2. **收尾归事件,不归这一发的应答** —— `permission:settled` 才是「核心认下了」
   *     的唯一凭据,而它同样会在**别人**答掉(网关回 1/2/3、超时自结算)时到达。
   *     拿 emit 的返回值清卡等于把「命令送到了」当成「审批结算了」;
   *  3. 命令**发不出去**(网断 / core 拒收)才回滚这一格并说一句 —— 人点了允许而
   *     它没允许,这件事必须让人知道(与 `abort` 那一段逐字同判)。
   */
  respondPermission: (toolCallId: string, decision: PermissionResponse) => void
  /**
   * **再往前接一页**(工单 5 ⑥)。幂等 —— 已经在取、或者上面没有了,就是恒等。
   *
   * 返回 `true` = 这一下真的发出去了(调用方据此知道要不要留一格补偿)。
   */
  loadOlder: () => boolean
  /**
   * **取一格大结果的正文**(工单 5 ②)。页里超过内联预算的结果只带
   * `{bytes, hash, preview}`,工具卡被展开的那一刻调它。
   *
   * 幂等:同一格在飞时不重发,取回来过就当场返回。取回来之后**就地换掉**挂着
   * 那枚引用的那几条消息(律①③:禁清屏),别的一格不动。
   */
  fetchToolResult: (ref: PageResultReference) => void
  /** 丢弃一条 overlay(失败后不想再试 / 关掉提示)。 */
  dismiss: (entryId: string) => void
  /** 挂一条本地提示(说的正是"这件事没有进账本")。 */
  notice: (kind: 'ask-rejected') => void
  /**
   * 测试用:**整张注册表**回到未启动的干净态(退订、拆掉每一台机器)。
   *
   * 它挂在状态上而不是注册表上,是因为调用点(测试与 HMR 退役)从前就是这一口;
   * 语义换成了「全表归零」而不是「这一台归零」—— 拆一台机器的那口叫 `dispose`,
   * 归注册表管,不外露给消费者。
   */
  reset: () => void
}

/**
 * **「引擎此刻在不在跑」的唯一产地。**
 *
 * 判据就是折叠产物上的 `activeRun`(`core/session/projection/reducer.ts`:
 * `run/start` 立牌、`run/end` 撤牌),经 `materializeChatMessages` 落成
 * `activeMessageId`。为什么是它而不是「活尾巴还在 / 最近一条 stream 没收尾」:
 *
 *  - 活尾巴是**渲染优化**的产物(每条 delta 立刻上屏),打包行一到它就被丢掉
 *    重攒 —— 它有没有,与「这一轮跑没跑完」中间隔着一层节拍;
 *  - `activeRun` 是账本上真真切切的一件事:开张与收摊各有一条事件,
 *    断线重连、整份重折之后它自己就对回来了,不需要第二套簿记。
 *
 * 写成选择器而不是 store 里的一格 `busy`,是因为它是**派生量**:多存一格
 * 就是多一个要维护的真相,而两个真相迟早对不上。
 */
export function selectEngineBusy(state: ChatSourceState): boolean {
  return state.activeMessageId !== undefined
}

/**
 * **一条会话的数据机器**。
 *
 * 它是个**值**:谁要看这条会话谁向注册表要一份,没有「模块里的那一个」。
 * 它只认自己那条会话 —— 分发在注册表那一层做完了,所以这里一处 `sessionId`
 * 的比对都没有(从前那两处过滤是单例的税)。
 *
 * S4-b 笔 1 起它是两套实现共有的那一面:推送的三只进料口不在这里,收进了各实现内部
 * (旧实现见 `chat-machine-legacy.ts` 的 `LegacyChatMachine`),分发由 `ChatBackend.attach` 做。
 */
export interface ChatSource {
  /** 这台机器绑的那条会话(构造之后不变)。 */
  readonly sessionId: string
  /** 可渲染状态那一面(zustand vanilla store —— React 那半边在 hook 里接)。 */
  readonly store: StoreApi<ChatSourceState>
  getState: () => ChatSourceState
  setState: (partial: Partial<ChatSourceState>) => void
  /** 起底 + 接上增量。**幂等** —— 已经起过底就当场返回。 */
  open: () => Promise<void>
  /** 拆机器:停掉在飞的重折、那只等收尾的表、按帧合并的推屏。幂等。 */
  dispose: () => void
}

/**
 * 注册表交给接缝的**收件人表**:推送到了,分给谁。
 *
 * 在册的与停靠着的机器在这里没有区别 —— 两者都活着,只差有没有人持有
 * (判词在 `chat-source.ts` 的 `find` 上)。
 */
export interface ChatRoster {
  /** 这条会话此刻活着的那一台;都没有就是 undefined(不造)。 */
  find: (sessionId: string) => ChatSource | undefined
  /** 此刻活着的全部:在册的在前、停靠的在后(连接恢复时逐台核对用)。 */
  live: () => Iterable<ChatSource>
  /**
   * 此刻**在册**的那几台(有人持有着)。连接恢复时在册的当场补齐、`live()` 里其余的(停靠的)排队补
   * —— 新后端的补齐一发要整本读账本(S4-b 笔 4,`data/next/chat-backend-next.ts`);旧实现不分。
   */
  present: () => Iterable<ChatSource>
}

/**
 * 注册表交给**每台机器**的几只手。
 *
 * 机器状态上有两口说的是注册表的事(`ChatSourceState.open` 换当前会话、`reset` 整表归零),
 * 起底之前要等推送接上,一轮跑完要经注册表广播出去。这四件事经这里递进去,机器不 import
 * 注册表 —— 那会绕成「注册表 → 实现 → 机器 → 注册表」一个环。
 */
export interface ChatRegistryHooks {
  /** 推送接上了才 resolve:起底之前先等它(先订上再拉,拉的那一刻起的事件不能漏)。 */
  ensureSubscribed: () => Promise<void>
  /** 换「当前会话」并等它起底(`ChatSourceState.open` 的落点)。 */
  openCurrent: (sessionId: string) => Promise<void>
  /** 整张注册表归零(`ChatSourceState.reset` 的落点)。 */
  resetAll: () => void
  /** 这条会话一轮跑完了(`chat-source.ts` 的 `onRunEnded` 订阅者会收到)。 */
  announceRunEnded: (sessionId: string) => void
}

/**
 * **一套聊天实现**。注册表经它造机器、经它接推送;它认识自己那一侧的传输与词汇,
 * 注册表一个都不认识。
 */
export interface ChatBackend {
  /** 造一台机器。只造不起底 —— 起底是 `open()`,由摆这片叶的人说了算。 */
  createMachine: (sessionId: string, registry: ChatRegistryHooks) => ChatSource
  /**
   * 把推送接到收件人表上:按 `sessionId` 分给 `roster.find` 查到的那一台,只喂自己造的;
   * 连接恢复时让 `roster.live()` 里自己造的每一台核对一次。
   * **幂等**,推送接上才 resolve(机器起底之前等的就是它)。
   */
  attach: (roster: ChatRoster) => Promise<void>
  /** 退订。幂等 —— 注册表整表归零与 HMR 退役都走它;退订之后再 `attach` 会重新订上。 */
  detach: () => void
}
