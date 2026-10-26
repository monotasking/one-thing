import { chooseBackend } from './backends'
import type { Mutation } from './kernel'
import { NextPermissionMode } from './next/permission-mode-next'

/**
 * **这条会话的权限开关:「先问我」/「直接动手」**(10-26,用户「权限开关呢?」)。输入框底下那一排、模型药丸旁边那一颗
 * 药丸(`composer/components/PermissionPill.tsx`)读写的就是这一格;项目抽屉的线程页回复框旁边同一颗。
 *
 * 新后端每条会话有一只开关(契约 `session.setYolo`,环境里的 `yolo`):开着 = 之后的工具调用一律不问人直接做;关着 = 读写
 * 工作目录不问、跑命令与碰工作目录以外的东西先问。新会话的缺省取设置 `permissions.defaultYolo`(「已授权」页那一格);
 * 项目里的线程没有自己的开关,永远读项目当前的。旧后端没有这件事。
 *
 * ── 能力自述(双数据层的规矩,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)─────────────────
 * 挑哪一套只在 `backends.ts` 判;一套实现交不交 `mode` 这一格,就是「这台后端有没有这只开关」—— 组件只问这一格在不在,
 * 没有「新后端时怎样」的分支(与 `permission-grants-backend.ts` 按节交格同一个形)。旧后端那一套是空的(不画药丸),
 * 新的在 `next/permission-mode-next.ts`。
 *
 * ── 这一格说什么 ───────────────────────────────────────────────────────────
 *  · `useMode(sessionId)`(hook):这条会话此刻是哪一档;**空串 = 还没建出会话的草稿态**,答设置的缺省、或在草稿态里
 *    切过的那一档(建会话那一下兑现,见实现文件头)。还不知道(环境没到)答 undefined —— 药丸不画,不拿一个猜的值顶。
 *  · `set`:切一档。忙态格子 = 会话 id(草稿态是空串那一格);乐观先翻、后端不认回滚 + 通知后端原话。线程不收(跟着项目)。
 */

/** 一条会话此刻的开关。 */
export interface PermissionMode {
  /** true = 直接动手(工具调用一律不问);false = 先问我。 */
  readonly direct: boolean
  /** 项目里的线程:开关跟着项目,这里只能看、不能切。 */
  readonly followsProject: boolean
}

/** 切一档的入参。`sessionId` 空串 = 草稿态。 */
export interface PermissionModeWrite {
  readonly sessionId: string
  readonly direct: boolean
}

export interface PermissionModeSlot {
  /** 一条会话(空串 = 草稿态)此刻的开关;不知道答 undefined。是一只 hook。 */
  readonly useMode: (sessionId: string) => PermissionMode | undefined
  /** 切一档。忙态格子 = `sessionId`。 */
  readonly set: Mutation<PermissionModeWrite, void>
}

export interface PermissionModeBackend {
  /** 这台后端有没有这只开关;没有就不画。 */
  readonly mode?: PermissionModeSlot
}

/** 旧后端那一套:没有这只开关。 */
const NO_SWITCH: PermissionModeBackend = {}

/**
 * 新后端那一份(热更换掉这只模块时要退掉它在流上订的推送;一个 `const` 持有器,不是模块级 `let`)。
 * `chooseBackend` 自己按工厂身份记住它,这里只为 dispose 再记一份。
 */
const builtNext: { current?: NextPermissionMode } = {}

/** 两个工厂都是模块级常量 —— `chooseBackend` 按工厂的身份记住造出来的那一份(新实现用到时才造)。 */
const legacyMode = (): PermissionModeBackend => NO_SWITCH
const nextMode = (): PermissionModeBackend => {
  builtNext.current = new NextPermissionMode()
  return builtNext.current
}

/** 这台壳用哪一套(判据只在 `backends.ts`)。只许在连通之后问。 */
export function permissionModeBackend(): PermissionModeBackend {
  return chooseBackend({ legacy: legacyMode, next: nextMode })
}

/**
 * **HMR 退役**(壳 CLAUDE.md 施工纪律):新后端那一份订着全局流、攥着两只缓存,寿命是这个模块实例 ——
 * 复用它自己的 `close()` 收掉,不写第二套。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
