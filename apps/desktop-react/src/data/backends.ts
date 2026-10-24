/**
 * **数据层新旧两套实现的唯一选择点**(S4-b;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2)。
 *
 * 每个业务一层接口(`ChatBackend`、`SessionsBackend` …)、两套实现,挑哪一套只在这里判。
 * 笔 1 只有旧实现,所以今天恒交旧的那一套;笔 2 在这里加按开关挑新实现的岔口,
 * 调用点一个字不改。
 *
 * ── 为什么是「调用方把候选交进来」,而不是这里 import 各家实现 ──────────────
 * 正本的写法是这只文件直接交出各业务的实现。照那样写,它得 import 每一家实现,而
 * `sessions-source.ts` 一 import 它,就把整台聊天机器的模块图拖进了自己的依赖里。
 * 那张图经 `chat-fold → references → … → expose/store` 走回 `sessions-source`,而
 * `expose/store.ts` 在模块作用域里调 `onSessionsRemoved`:谁先 import `sessions-source`
 * (`session-view-state.ts` 就是一个),`expose/store` 就会在 `sessions-source` 自己的
 * `removedListeners` 初始化之前跑起来,当场撞 TDZ。所以各业务自己 import 自己那两套实现,
 * 交进来让这里挑 —— 判据仍只有这一处,模块图也不因此多出一条回环。
 */

/** 一个业务的几套实现。笔 1 只有旧的那一套。 */
export interface BackendChoices<T> {
  /** 旧后端那一套(`*-legacy.ts`)。 */
  readonly legacy: T
}

/** 挑一套。今天恒交旧的那一套。 */
export function chooseBackend<T>(choices: BackendChoices<T>): T {
  return choices.legacy
}
