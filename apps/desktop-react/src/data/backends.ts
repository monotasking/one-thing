import { backendKind } from '../platform/backend-kind'

/**
 * **数据层新旧两套实现的唯一选择点**(S4-b;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2)。
 *
 * 每个业务一层接口(`ChatBackend`、`SessionsBackend` …)、两套实现,挑哪一套只在这里判 ——
 * 判据是 `platform/backend-kind.ts` 那一个事实,全壳只有这里、`main.tsx` 的启动表与
 * `platform/connection.ts` 三处许读它(单测扫源码钉着)。组件里没有「新后端时怎样」的分支。
 *
 * ── 为什么是「调用方把候选交进来」,而不是这里 import 各家实现 ──────────────
 * 正本的写法是这只文件直接交出各业务的实现。照那样写,它得 import 每一家实现,而
 * `sessions-source.ts` 一 import 它,就把整台聊天机器的模块图拖进了自己的依赖里。
 * 那张图经 `chat-fold → references → … → expose/store` 走回 `sessions-source`,而
 * `expose/store.ts` 在模块作用域里调 `onSessionsRemoved`:谁先 import `sessions-source`
 * (`session-view-state.ts` 就是一个),`expose/store` 就会在 `sessions-source` 自己的
 * `removedListeners` 初始化之前跑起来,当场撞 TDZ。所以各业务自己 import 自己那两套实现,
 * 交进来让这里挑 —— 判据仍只有这一处,模块图也不因此多出一条回环。
 *
 * ── 候选是函数(S4-b 笔 2)──────────────────────────────────────────────
 * 交进来的是**工厂**,不是现成的实例:新实现(`data/next/` 里的类)用到时才造,import 不做事;
 * 挑中的那个工厂**只调一次**,造出来的那一份按工厂的身份记住(所以工厂要是模块级常量,
 * 每次现写一个箭头就等于每次造一份新的)。只有新实现的业务(笔 5 的新会话列表)只交 `next`,
 * 开关关着时这里答 undefined,调用方照旧用旧的那一套界面。
 */

/** 一个业务的几套实现(工厂)。 */
export interface BackendChoices<T> {
  /** 旧后端那一套(`*-legacy.ts`)。 */
  readonly legacy: () => T
  /** 新后端那一套(`data/next/`)。 */
  readonly next: () => T
}

/** 只有新实现的业务(新设计,只接新后端)。 */
export interface NextOnlyChoice<T> {
  readonly legacy?: undefined
  readonly next: () => T
}

/** 挑中的工厂造出来的那一份(按工厂身份记;造一次)。 */
const built = new WeakMap<() => unknown, unknown>()

function build<T>(factory: () => T): T {
  if (built.has(factory)) return built.get(factory) as T
  const instance = factory()
  built.set(factory, instance)
  return instance
}

/** 挑一套。两套都有的业务恒有答案;只有新实现的业务在旧后端下答 undefined。 */
export function chooseBackend<T>(choices: BackendChoices<T>): T
export function chooseBackend<T>(choices: NextOnlyChoice<T>): T | undefined
export function chooseBackend<T>(choices: BackendChoices<T> | NextOnlyChoice<T>): T | undefined {
  const factory = backendKind() === 'next' ? choices.next : choices.legacy
  return factory ? build(factory) : undefined
}
