import { chooseBackend } from './backends'
import type { Mutation } from './kernel'
import { NextBackgroundCommands } from './next/background-commands-next'

/**
 * **这条会话里 AI 在后台起的命令**(10-26;bash 带 `background: true` 起的开发服务器一类)。输入框顶上那一条
 * (`composer/strips/background.tsx`)读写的就是这一格:有几条在跑、每条的编号 / 命令 / 跑了多久或退出码 / 输出文件,
 * 停一条、清掉已经退出的。
 *
 * ── 能力自述(双数据层的规矩,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)─────────────────
 * 挑哪一套只在 `backends.ts` 判;一套实现交不交 `commands` 这一格,就是「这台后端有没有后台命令这件事」—— 组件只问这一格
 * 在不在,没有「新后端时怎样」的分支。旧后端没有这件事(它的后台进程走另一套工具卡),那一套是空的;新的在
 * `next/background-commands-next.ts`(契约 `background`)。
 *
 * ── 这一格说什么 ───────────────────────────────────────────────────────────
 *  · `useCommands(sessionId)`(hook):这条会话的后台命令,按编号排;还没问到答 undefined(条不画,不拿空表顶)。
 *  · `stop`:停一条(忙态格子 = `<会话 id>#<编号>`);成了那一条变成已退出。
 *  · `clearExited`:清掉这条会话里已经退出的(忙态格子 = 会话 id);乐观先从表里拿掉,后端不认回滚。
 */

/** 一条后台命令。 */
export interface BackgroundCommandRow {
  readonly number: number
  readonly command: string
  /** 去掉颜色的纯文字一直写在这里(绝对路径)。 */
  readonly outputFile: string
  readonly startedAt: number
  readonly running: boolean
  readonly exitCode: number | null
  readonly signal: string | null
  readonly endedAt: number | null
}

export interface BackgroundCommandTarget {
  readonly sessionId: string
  readonly number: number
}

export interface BackgroundCommandsSlot {
  /** 这条会话的后台命令;还没问到答 undefined。是一只 hook。 */
  readonly useCommands: (sessionId: string) => readonly BackgroundCommandRow[] | undefined
  readonly stop: Mutation<BackgroundCommandTarget, void>
  readonly clearExited: Mutation<{ readonly sessionId: string }, void>
}

export interface BackgroundCommandsBackend {
  /** 这台后端有没有后台命令这件事;没有就不画。 */
  readonly commands?: BackgroundCommandsSlot
}

/** 旧后端那一套:没有这件事。 */
const NONE: BackgroundCommandsBackend = {}

/** 新后端那一份(热更时退掉它在流上的订阅;一个 `const` 持有器,不是模块级 `let`)。 */
const builtNext: { current?: NextBackgroundCommands } = {}

const legacyCommands = (): BackgroundCommandsBackend => NONE
const nextCommands = (): BackgroundCommandsBackend => {
  builtNext.current = new NextBackgroundCommands()
  return builtNext.current
}

/** 这台壳用哪一套(判据只在 `backends.ts`)。只许在连通之后问。 */
export function backgroundCommandsBackend(): BackgroundCommandsBackend {
  return chooseBackend({ legacy: legacyCommands, next: nextCommands })
}

/** **HMR 退役**:新后端那一份订着全局流、攥着一族缓存,寿命是这个模块实例 —— 复用它自己的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
