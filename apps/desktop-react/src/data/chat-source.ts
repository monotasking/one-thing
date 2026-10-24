import type { PresentedResource } from '@shared/events/session-commands'
import { useEffect, useSyncExternalStore } from 'react'
import { useStore } from 'zustand'
import type { PermissionResponse } from '@shared/ipc/permissions'
import type { ResolvedSegment } from '../references/segment'
import type { PageResultReference } from './page-results'
import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource, ChatSourceState } from './chat-backend'
import { chooseBackend } from './backends'
import { legacyChatBackend } from './chat-backend-legacy'
import { NextChatBackend } from './next/chat-backend-next'
import { onSessionsDeleted } from './sessions-source'

/**
 * 聊天区的**真数据源**(D3,路线 A;W5-a 起**一条会话一台**)。
 *
 * ── W5-a:从「全应用一台」改成「一条会话一台 + 一张注册表」 ───────────────
 * 从前这只文件是一台模块级单例:15 个模块级可变量(活折 / 活尾巴 / 水位 / 那对
 * 推送订阅 / 防串号闸)全部是「这个模块实例」的事实,于是**同时只能看一条会话**
 * —— 换会话就是把那台机器整个掉头,两处 `envelope.sessionId !== get().sessionId`
 * 的过滤就是这件事在代码里的形状。会话多开(W5)要的正是它们各活各的,所以:
 *
 *  · `createChatSource(sessionId)` —— **一条会话的数据机器**。上面那 15 格全部
 *    收进实例;它只认自己那条会话,不需要任何过滤;
 *  · `chatSources` —— **生命周期**。按会话 id 引用计数(`acquire` / `release`),
 *    归零后延迟一拍(微任务)再收 —— 所以「同一次提交里先卸后挂」(React
 *    StrictMode / 换 key)不会把机器拆了重建,判据是**次序**不是时间窗
 *    (与 `focus/registry.ts` 的 `pendingUnregister` 同一条判例)。
 *    **那一拍收走的去处是停靠池,不是 `dispose`**(C1 · §5.1,见下面「停靠池」
 *    那一节):最近看过的几条留在内存里照收事件,切回来零加载;
 *    真正的拆卸只发生在被挤出池、会话没了、或整表重置的时候;
 *  · **推送订阅全进程只有一对**,住在注册表上,按 `envelope.sessionId` 分发到
 *    实例。从前每次 `open()` 退订重订一次(而且订的是「当前这条」),多开时
 *    那条路会让后开的那条把先开的那条挤掉。
 *
 * ── 「当前会话」那一格(`useChatSource` / 三个自由函数的缺省)──────────────
 * 壳里还有几处**全局面**在说「当前会话」(输入面板的忙态、`expose` 建会话之后
 * 那一手 `open`)。它们今天读注册表的 `current` 槽,而这一格由**唯一在场的那片
 * 会话叶**宣布(`ChatStream` 的 effect)。W5-b 会把它换成「焦点叶的活动 session
 * tab」那条投影(裁定 3),消费者一行不用改 —— 这正是这一格存在的理由。
 *
 * ── S4-b 笔 1:机器与推送分发搬出去了 ─────────────────────────────────────
 * 这只文件今天只剩**注册表、停靠池与对外的 hooks**。一条会话一台的那台机器搬到了
 * `chat-machine-legacy.ts`;上面说的「那一对推送订阅」与按 `sessionId` 的分发搬到了
 * `chat-backend-legacy.ts`。两样都经接缝 `ChatBackend`(`chat-backend.ts`)接回来:注册表
 * 造机器走 `createMachine`,订推送走 `attach(roster)` —— 把收件人表交过去,由实现自己分。
 * 上面两节说的事一件没变,变的只是住处;说机器本身的那几节(取数、节拍、重试闸)跟着
 * 机器搬过去了。`ChatSourceState` / `ChatSource` / `selectEngineBusy` 住进了接缝那只文件,
 * 这里原样转交,消费者的 import 一行不改。
 *
 * 笔 2 起接缝有了第二套实现:开关 `ONETHING_BACKEND_NEXT=1` 时 `chatBackend()` 挑的是
 * `data/next/chat-backend-next.ts`(新后端的全局流 + 契约 `fold`),注册表、停靠池与 hooks 一个字不分岔。
 */

export type { ChatSource, ChatSourceState, ChatSourceStatus } from './chat-backend'
export { selectEngineBusy } from './chat-backend'

/* ── 「这条会话一轮跑完了」的通知面(「改动」面 · 壳半边)──────────────────
 *
 * ── 它为什么是一条接缝,而不是让别人自己去订账本 ──────────────────────────
 * 「一轮跑完 = 工作树可能变了」是**别的面**的判据(改动面要据此重问一次 git),
 * 而账本行的分发与折叠住在这只文件里:一条 `run/end` 要经过注册表分发、缺号重折、
 * 「这一条落不落得到手里这份折叠上」三道闸才算数。让每个消费者各自去订 SSE 再自己
 * 判一遍 `type === 'run/end'`,就是把这三道闸各抄一份 —— 而抄漏哪一道,表现都是
 * 「有时候不刷新」。
 *
 * 与 `sessions-source.onSessionsRemoved` 逐字同一条接缝纪律:这一层只把
 * **哪条会话跑完了**交出去,不认识任何一块面;听不听、刷不刷由订阅方自己说
 * (改动面只认环境会话那一条 —— 判词在 `changes-source.ts` 上)。
 *
 * 模块级订阅表 = 这个模块实例的寿命(09-01 立法),所以它跟着这只文件已有的那段
 * HMR 退役一起归零 —— **不写第二套拆卸**。
 */
export type RunEndedListener = (sessionId: string) => void

const runEndedListeners = new Set<RunEndedListener>()

/** 订阅「某条会话一轮跑完了」。返回退订函数。 */
export function onRunEnded(listener: RunEndedListener): () => void {
  runEndedListeners.add(listener)
  return () => runEndedListeners.delete(listener)
}

/** 只给这只文件自己用:发一轮。一个订阅者炸掉不许拖累下一个。 */
function announceRunEnded(sessionId: string): void {
  for (const listener of [...runEndedListeners]) listener(sessionId)
}

/* ── 注册表:谁活着、活多久、事件分发给谁 ─────────────────────────────── */

interface RegistryEntry {
  source: ChatSource
  /** 还有几个人在看这条会话(hook 一份、`current` 槽一份)。 */
  refs: number
}

const entries = new Map<string, RegistryEntry>()
/** 归零之后排着的那一拍**停靠**(键 = sessionId)—— 见 `release` 的注。 */
const sweeping = new Set<string>()

/* ── 停靠池:归零之后不拆,先停一会儿(C1 · §5.1)────────────────────────
 *
 * ── 病与真因 ────────────────────────────────────────────────────────────
 * 用户原话:「tab 切换 session 我还需要 load session」。真因不在网络也不在 core:
 * 一片叶换掉会话 ref → 旧会话的引用归零 → 下一拍把**整台机器**拆了;切回来
 * `acquire` 重新 `runLoad`,从 core 再拉一遍账本。**不是网络慢,是壳把它扔了。**
 *
 * 所以归零之后不 `dispose`,改成**停靠**:机器原样活着(那对推送订阅是全进程
 * 共用的一对,停靠的机器照样在 `find` 的收件人表上,所以内容仍旧跟着核心走),
 * 只是没人持有它。切回来 `acquire` 把它从池里取回,`open()` 撞上 `runLoad` 那句
 * `if (fold) return` 当场返回 —— 一发 `listRaw` 都不打。
 *
 * ── 为什么有上限,为什么是 8 ────────────────────────────────────────────
 * 一台机器手里攥着那条会话的**整棵折出来的树**。单条会话可以很大:07 月那次
 * 事故里一条会话脱水前 14.6MB(脱水后 567KB),而这里停着的是折完的活树。
 * 所以池是 **LRU 且有封顶**,不是「留着不管」:最近看过的几条零加载,更早的
 * 那些老老实实拆掉。8 是拍点 ④ 的缺省 —— 够覆盖「在几条会话之间来回切」这个
 * 真实用法,又不至于把八条以上的大树全钉在内存里。改这个数是一次拍板。
 *
 * ── 出池的四条路,其中**三条会把机器拆掉** ─────────────────────────────
 *  · 被取回(`acquire` / `retain` / `ensure` 命中)—— 机器回到在册那一头,
 *    **不拆**,这是停靠池存在的全部理由;
 *  · 池满逐出 —— 最早停的那条真 `dispose`(`dock` 里那个 while);
 *  · 会话**真的被删** —— `forget`,接在名册的 `onSessionsDeleted` 上;
 *  · 整张表归零 —— `resetAll()`(HMR 退役与测试的那一口,在册的与停靠的一起拆)。
 *
 * 名单到此为止:**换工作区不在里面**(C3 之前它在,病历见 `forget` 头上)。
 */

/** 停靠池上限(拍点 ④)。**Map 的插入序就是 LRU 序**:最早停的排在最前。 */
export const CHAT_SOURCE_DOCK_LIMIT = 8

const docked = new Map<string, ChatSource>()

/** 停一台。已经在池里就挪到队尾(重新算「最近」),满了从队首挤。 */
function dock(id: string, source: ChatSource): void {
  ensureRosterHook()
  docked.delete(id)
  docked.set(id, source)
  while (docked.size > CHAT_SOURCE_DOCK_LIMIT) {
    const oldest = docked.keys().next()
    if (oldest.done) break
    evict(oldest.value)
  }
}

/** 挤出去 = 这一台**真的**拆掉。池里没有它就是一次恒等。 */
function evict(id: string): void {
  const parked = docked.get(id)
  if (!parked) return
  docked.delete(id)
  parked.dispose()
}

/** 取回。池里没有 = undefined(调用方去造一台新的)。 */
function undock(id: string): ChatSource | undefined {
  const parked = docked.get(id)
  if (!parked) return undefined
  docked.delete(id)
  return parked
}

/**
 * 一批会话**真的被删了** —— 停靠池里那几台立刻拆掉。
 *
 * ── 它订的为什么不是 `onSessionsRemoved`(C1 的留账,09-10 结清)────────
 * 那一条**把「被删」与「离开这个工作区」说成同一句话**(两个产地:
 * `sessions-source` 的 `onLifecycle` 与 `onSpaceChanged`),而对形态机来说两者
 * 确实是同一件事(那张卡不在序列里了)。C1 落地时先接了它,理由是「保守的
 * 那一侧:换空间再换回来最坏重载一次」—— 那句话低估了代价:换个工作区再换
 * 回来,**整池八台机器一起被 `forget → evict → dispose`**,每一条会话都得重新
 * 拉一遍账本,正是停靠池要治的那个病本身。
 *
 * C3(a9d8e7e2)为伴随面立的 `onSessionsDeleted` 正是缺的那一格:它只从
 * `onLifecycle` 的 `deleted` 那一支发,`onSpaceChanged` 不发。停靠池与伴随面
 * 要的是同一句话 —— **「这条会话没了」而不是「它不在这个屏幕上了」**,所以
 * 两处订同一条,理由整段写在 `sessions-source.onSessionsDeleted` 上。
 *
 * 换工作区之后停靠池原样留着:那些机器还挂在收件人表上跟着核心走(全进程
 * 共用的那一对推送订阅不按工作区分),切回去照旧零 `listRaw`。而一台**为一条
 * 已经删掉的会话活着的机器**仍然当场拆 —— 它不可观测,只会让内存长起来。
 *
 * **在册的那些一格不动**:它们有人持有着(屏幕上正开着),该由引用账收走。
 */
function forget(sessionIds: readonly string[]): void {
  for (const id of sessionIds) evict(id)
}

/**
 * 接上名册那条「真的被删了」的接缝(**不是**「离场」那一条,判词在 `forget` 上)。
 * **惰性**(第一次真的停靠时才接)—— 模块作用域里接线会在
 * 这台壳那条存量 import 环上读到 TDZ(判例写在 `content/session-projection.ts`
 * 头上),而第一次停靠一定发生在整棵树跑起来之后。
 */
let stopRoster: (() => void) | undefined
function ensureRosterHook(): void {
  if (stopRoster) return
  stopRoster = onSessionsDeleted(forget)
}
/** 「当前会话」那一格 + 它自己持的那一份引用。 */
let currentId = ''
let currentRef: ChatSource | undefined
const currentListeners = new Set<() => void>()

function notifyCurrent(): void {
  for (const listener of [...currentListeners]) listener()
}

/**
 * 在册的那一台;没有就**先问停靠池**,还没有才造一台新的。
 *
 * 问池那一句就是「不重载」的全部入口:取回的是**同一个对象**,它的折叠状态、
 * 水位、活尾巴一格没动,所以随后那一句 `open()` 撞上 `runLoad` 的 `if (fold) return`
 * 当场返回。造一台新的才会有 `listRaw`。
 */
function ensure(id: string): ChatSource {
  const hit = entries.get(id)
  if (hit) return hit.source
  const parked = undock(id)
  const source = parked ?? chatBackend().createMachine(id, registryHooks)
  entries.set(id, { source, refs: 0 })
  return source
}

/**
 * **持有一份**:机器活着,但**不起底**。
 *
 * 「有人在读这台机器」与「这条会话该载入」是两件事:读一格 `sentTick` 不该把一条
 * 会话拉起来(测试里摆好的状态会被那一下的 `listRaw` 冲掉,真机上则是「谁都能顺手
 * 起一条会话」)。起底那一下由**摆这片叶的人**说了算,见 `acquire`。
 */
function retain(id: string): ChatSource {
  const source = ensure(id)
  entries.get(id)!.refs += 1
  return source
}

/**
 * **持有一份并起底** —— 「这一片叶要看这条会话」。
 * 起底幂等:第二片叶开同一条会话不会让它再拉一次 `listRaw`。
 */
function acquire(id: string): ChatSource {
  const source = retain(id)
  void source.open()
  return source
}

/**
 * 少一个看客。归零**不当场拆** —— 排下一拍(微任务)再看:同一次提交里「先卸后挂」
 * (React StrictMode 的双调用、换 `key`、换会话时先跑完所有 cleanup 再跑所有 setup)
 * 在那一拍之前就已经把引用加回来了,于是机器原样留着。
 *
 * 判据是**次序**不是时间窗:一次重挂的卸载与再挂载排在同一个宏任务里,微任务一定
 * 排在它们之后 —— 这与 `focus/registry.ts` 的 `pendingUnregister` 是同一条判例。
 *
 * **归零之后是停靠,不是拆卸**(C1 · §5.1)。那一拍到了、还是没人要,机器从在册
 * 那一头挪进停靠池;真正的 `dispose` 只发生在被挤出池或会话没了的时候。
 */
function release(id: string): void {
  const entry = entries.get(id)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  if (entry.refs > 0) return
  if (sweeping.has(id)) return
  sweeping.add(id)
  queueMicrotask(() => {
    sweeping.delete(id)
    const still = entries.get(id)
    if (!still || still.refs > 0) return
    entries.delete(id)
    dock(id, still.source)
  })
}

/**
 * 这一侧用哪套实现(挑的判据只在 `backends.ts`)。候选是函数:新实现用到时才造、造一次 ——
 * 两个工厂都是模块级常量,`chooseBackend` 按工厂的身份记住造出来的那一份。
 */
const legacyChat = (): ChatBackend => legacyChatBackend
const nextChat = (): ChatBackend => new NextChatBackend()
function chatBackend(): ChatBackend {
  return chooseBackend({ legacy: legacyChat, next: nextChat })
}

/**
 * 交给实现的**收件人表**:按会话查用 `find`(在册的或停靠着的),逐台核对用 `live`
 * —— 在册的在前、停靠的在后,与搬家前那两圈 for 的次序逐字相同;`present` 只交在册的那几台。
 */
const roster: ChatRoster = {
  find,
  *live() {
    for (const { source } of entries.values()) yield source
    yield* docked.values()
  },
  *present() {
    for (const { source } of entries.values()) yield source
  },
}

/**
 * 交给每台机器的几只手(判词在接缝的 `ChatRegistryHooks` 上)。`chatSources` 在下面才
 * 定义,所以那两口包一层箭头,到调用时才去读它。
 */
const registryHooks: ChatRegistryHooks = {
  ensureSubscribed,
  openCurrent: (id) => chatSources.openCurrent(id),
  resetAll: () => chatSources.resetAll(),
  announceRunEnded,
}

/** 推送接上了才 resolve —— 交给实现去订,幂等(机器起底之前等的就是它)。 */
function ensureSubscribed(): Promise<void> {
  return chatBackend().attach(roster)
}

/**
 * 这条会话此刻**活着的**那一台 —— 在册的,或者停靠着的。
 *
 * 停靠的机器与在册的机器在这里**没有区别**:两者都是活的,区别只在有没有人
 * 持有着。这一句是「停靠期间内容仍旧跟着核心走」的全部实现(C1 · §5.1)。
 */
function find(id: string): ChatSource | undefined {
  return entries.get(id)?.source ?? docked.get(id)
}

/** 退订推送 —— 交给实现去退,幂等。 */
function unsubscribeAll(): void {
  chatBackend().detach()
}

/**
 * **谁在看哪条会话、看多久** —— 一条会话的数据机器的生命周期全在这张表上。
 *
 * 它是**进程级**的一格,和 `chatPort` 那只惰性单例同源:机器的寿命由看客决定,
 * 而看客散落在 React 树里,总得有一处替它们记账。表本身没有可渲染状态 ——
 * 唯一会变的那格(`current`)有自己的订阅口。
 */
export const chatSources = {
  /** 「这一片叶要看这条会话」:拿一份并起底,用完 `release`。 */
  acquire,
  /** 「我只是要读它」:拿一份但不起底(见 `retain` 的注),用完 `release`。 */
  retain,
  release,
  /** 只看不持有:在册的或停靠着的那一台,都没有就是 undefined(不造)。 */
  get: (id: string): ChatSource | undefined => find(id),
  /** 造一台但不持有 —— 渲染期要有东西可读,持有那一份由 effect 补上。 */
  ensure,
  ensureSubscribed,
  /** 「当前会话」是哪条。 */
  currentSessionId: (): string => currentId,
  /**
   * 「当前会话」那台机器。**惰性**:第一次问的时候才造(空会话那一台也是一台,
   * 它恒 idle)。返回值在 `current` 没换人之前是同一个对象 —— `useSyncExternalStore`
   * 的快照契约要的正是这一条。
   */
  currentSource: (): ChatSource => {
    if (!currentRef) currentRef = acquire(currentId)
    return currentRef
  },
  subscribeCurrent: (listener: () => void): (() => void) => {
    currentListeners.add(listener)
    return () => void currentListeners.delete(listener)
  },
  /**
   * 换「当前会话」。今天由唯一在场的那片会话叶宣布(`ChatStream` 的 effect),
   * W5-b 换成焦点叶投影。**先取后放**:同一条会话时是恒等,换人时新的先立住,
   * 旧的才松手(不然中间那一拍会把机器拆了又造)。
   */
  setCurrent: (id: string): ChatSource => {
    if (currentRef && currentId === id) return currentRef
    const next = acquire(id)
    const prev = currentRef
    currentId = id
    currentRef = next
    notifyCurrent()
    if (prev) release(prev.sessionId)
    return next
  },
  /** 兼容口:换当前会话并等它起底(`ChatSourceState.open` 的落点)。 */
  openCurrent: (id: string): Promise<void> => chatSources.setCurrent(id).open(),
  /**
   * **会话没了 → 停靠池里那几台立刻拆掉**。名册那条接缝自己会调它;
   * 导出这一口是为了让它可被直接反证(见 `forget` 头上的注)。
   */
  forget,
  /** 测试用:整张表回到未启动的干净态(退订 + 拆掉每一台机器,含停靠着的)。 */
  resetAll: (): void => {
    unsubscribeAll()
    for (const entry of [...entries.values()]) entry.source.dispose()
    entries.clear()
    for (const parked of [...docked.values()]) parked.dispose()
    docked.clear()
    stopRoster?.()
    stopRoster = undefined
    sweeping.clear()
    currentRef = undefined
    currentId = ''
    notifyCurrent()
  },
  /** 只读快照:**在册**(有人持有着)的是哪几条会话(测试与排障用)。 */
  ownedIds: (): string[] => [...entries.keys()],
  /** 只读快照:**停靠池**里此刻是哪几条,队首 = 最早停的那条(测试与排障用)。 */
  dockedIds: (): string[] => [...docked.keys()],
}

/* ── React 那半边 ─────────────────────────────────────────────────────── */

/**
 * **读一条会话的数据源**。
 *
 * 两件事一句话做完:渲染期 `ensure` 保证有东西可读(第一帧就拿得到那条会话自己的
 * 空态,而不是上一条会话的树);挂载期 `retain` 持有一份引用,卸载时归还 ——
 * 所以「读」与「活多久」不会分家(读了不持有 = 机器可能在你眼皮底下被拆掉)。
 *
 * **读不起底**:起底是「摆这片叶的人」说的(`chatSources.acquire`),不是读的人 ——
 * 否则任何一处顺手读一格都会把一条会话拉起来。
 *
 * **留账**:渲染期造出来、effect 却没跑到(组件在提交与副作用之间就被丢弃)的那一格
 * 会留在表上。它是**惰的** —— 没起底、没订阅、没表、没 rAF 环,只占一个 Map 键;
 * 拿微任务去扫它反而危险(React 的 passive effect 排在宏任务里,扫掉的正是这一帧
 * 渲染刚拿到手的那台)。`resetAll()` 会清掉它们。
 */
export function useChatSourceOf<T>(sessionId: string, selector: (state: ChatSourceState) => T): T {
  const source = chatSources.ensure(sessionId)
  useEffect(() => {
    chatSources.retain(sessionId)
    return () => chatSources.release(sessionId)
  }, [sessionId])
  return useStore(source.store, selector)
}

/**
 * **读「当前会话」的数据源**(兼容面)。
 *
 * 全局面(输入面板的忙态)与非组件写法的缺省都读这一格。它不是第二台机器 ——
 * 它就是 `current` 槽指着的那一台。W5-b 把 `current` 换成焦点叶投影之后,
 * 这只 hook 与三个自由函数的缺省一起退役,消费者改成显式传会话 id。
 */
function useCurrentChatSource<T>(selector: (state: ChatSourceState) => T): T {
  const source = useSyncExternalStore(
    chatSources.subscribeCurrent,
    chatSources.currentSource,
    chatSources.currentSource,
  )
  return useStore(source.store, selector)
}

export const useChatSource = Object.assign(useCurrentChatSource, {
  getState: (): ChatSourceState => chatSources.currentSource().getState(),
  setState: (partial: Partial<ChatSourceState>): void =>
    chatSources.currentSource().setState(partial),
})

/**
 * **HMR 退役**(09-01,性能调查坐实:同一帧里出现两个不同 `?t=` 版本的 chat-source
 * 各自的 rAF 回调 —— 热更之后旧模块的订阅与推屏环没死,两台折叠器同时活着各自推屏)。
 *
 * 这个文件的**模块级副作用**全部收在注册表上了:那对推送订阅、每台机器的按帧
 * 合并 rAF 环、`abortWatch` 那只表、整张实例表。它们的寿命是「这个模块实例」,
 * 而热更换的正是模块实例 —— 不退役,旧实例的订阅照收事件、照推屏,而它的折叠状态
 * 永远停在换模块那一刻,与新实例交替上屏。
 *
 * 退役直接用注册表已有的那一口 `resetAll()` —— 别写第二套拆卸逻辑(两套拆卸迟早
 * 漏一格)。它自身幂等,重复调用无害。
 *
 * 生产构建里 `import.meta.hot` 是 undefined,整段被 tree-shake 掉。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    chatSources.resetAll()
    // 「一轮跑完了」那张订阅表也是这个模块实例的东西:不清它,热更之后旧实例的
    // 订阅者还挂在旧表上,而发通知的是新实例 —— 表现是「改动面再也不自动刷新了」。
    runEndedListeners.clear()
  })
}

/**
 * 非组件上下文的写法(composer store 的接缝就是这一口)。
 *
 * `sessionId` 缺省 = 「当前会话」。W5-b 之后 composer 会显式传焦点叶那一条 ——
 * 参数排在最后而不是最前,正是为了那一天能一处一处地换过去而不惊动别的调用点。
 */
export function sendChatMessage(
  text: string,
  attachments = 0,
  sessionId?: string,
  segments?: readonly ResolvedSegment[],
  files?: readonly File[],
  presented?: readonly PresentedResource[],
): boolean {
  return sourceFor(sessionId)?.getState().send(text, attachments, segments, files, presented) ?? false
}

export function pushChatNotice(kind: 'ask-rejected', sessionId?: string): void {
  sourceFor(sessionId)?.getState().notice(kind)
}

/** 同上,给输入面板那条接缝(composer/sink.ts)用的非组件写法。 */
export function abortChatRun(sessionId?: string): void {
  sourceFor(sessionId)?.getState().abort()
}

/**
 * 答一张权限卡的**非组件写法**(权限卡那颗键的落点)。
 *
 * 为什么是自由函数而不是让卡自己 `useChatSourceOf(sessionId, s => s.respondPermission)`:
 * 那是**第二格订阅**。壳里一条长会话可以有两百张工具卡,每一张挂一个槽 ——
 * 槽已经为「我这一次调用有没有卡」订着一格(它靠 `Object.is` 恒等在九成的帧里
 * 不重渲染),再为一个**身份恒定的动作**订第二格,是白付两百份订阅的钱。
 * 与 `sendChatMessage` / `abortChatRun` 同一条判例、同一种形状。
 */
export function respondChatPermission(
  toolCallId: string,
  decision: PermissionResponse,
  sessionId?: string,
): void {
  sourceFor(sessionId)?.getState().respondPermission(toolCallId, decision)
}

/**
 * **再往前接一页**的非组件写法(工单 5 ⑥)。
 *
 * 与 `sendChatMessage` / `respondChatPermission` 同一条判例:调用方是一个滚动
 * 回调(`ChatStream` 的 `expandOnScroll`),它在 React 之外跑、要的是「此刻那台
 * 机器」而不是一格订阅 —— 为一个身份恒定的动作订一格 store,是白付订阅的钱。
 *
 * 返回 `true` = 这一下真的发出去了(调用方据此决定要不要留那格补偿)。
 */
export function loadOlderChatMessages(sessionId?: string): boolean {
  return sourceFor(sessionId)?.getState().loadOlder() ?? false
}

/**
 * **取一格大结果的正文**的非组件写法(工单 5 ②)。
 *
 * 调用方是工具抽屉 —— 一条长会话里两百张卡,每张为一个身份恒定的动作订一格
 * store 正是 `respondChatPermission` 那条判例在治的病,所以这里同样是自由函数。
 */
export function fetchChatToolResult(ref: PageResultReference, sessionId?: string): void {
  sourceFor(sessionId)?.getState().fetchToolResult(ref)
}

/** 缺省 = 当前会话那一台;显式给了 id 就只认表上那一台(没有就什么都不做)。 */
function sourceFor(sessionId: string | undefined): ChatSource | undefined {
  return sessionId === undefined ? chatSources.currentSource() : chatSources.get(sessionId)
}
