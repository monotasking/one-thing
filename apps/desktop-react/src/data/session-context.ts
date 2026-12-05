import { chooseBackend } from './backends'
import { NextSessionContext } from './next/session-context-next'

/**
 * **这一轮给 AI 带了什么**(10-26;读数环 →「明细」→ 聊天右边那条抽屉,`content/session-context/`)。
 *
 * 一次请求里 AI 看到的东西分五块:谁在回答(模型、思考档、对话规则、动手前问不问 —— 这四格读的是别处现成的那几份,
 * 不在这一格里)、每次都带的说明(system 各段)、每轮附上的现况(环境块)、能用的工具、对话历史。这一格交后四块:
 * 每一块的名字、谁放进去的、上一次请求里它估多少 token、AI 看到的原文。
 *
 * ── 能力自述(双数据层的规矩,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)─────────────────
 * 一套实现交不交 `context` 这一格,就是「这台后端答不答得出这件事」—— 组件只问这一格在不在:不在,读数环照旧只有悬停
 * 那张卡,没有「明细」。旧后端答不出(它没有按段的预算与来源),那一套是空的;新的在 `next/session-context-next.ts`
 * (契约 `session.environmentSources` / `session.environment` / `session.budget` / `session.tools`、`extensions.list`、
 * `agent.forSession`)。
 *
 * ── 名字与来源从哪来(能力自述、别人读表)────────────────────────────────────
 * 每一段 system、每一块现况是哪只扩展放进去的,后端跑环境变换时记下来(`environmentSources` 的 `by`);它叫什么由那只
 * 扩展在自己的清单里声明(`extensions.list` 的 `environment`)。这里一个扩展的名字都不认:新扩展往每轮附上一块,
 * 抽屉里自己多一行。核心自己放的(工具用法那一段、核心登记的工具)写「内置」。
 */

/** 一块:名字、谁放进去的、上一次请求里估多少 token、原文。 */
export interface ContextRow {
  readonly id: string
  readonly name: string
  /** 放进去的那一方的名字;不知道答 null。 */
  readonly source: string | null
  /** 上一次请求里这一块估多少 token;还没发过 / 这一块上一次没有答 null。 */
  readonly tokens: number | null
  /** AI 看到的原文;null = 没有可展开的(对话历史的原文就是上面那些消息)。 */
  readonly text: string | null
}

/** 能用的工具,按来源一组。 */
export interface ContextToolGroup {
  readonly id: string
  readonly source: string
  readonly tokens: number | null
  readonly tools: readonly ContextTool[]
}

export interface ContextTool {
  readonly name: string
  /** 给 AI 看的说明;不知道答空串。 */
  readonly description: string
  readonly tokens: number | null
}

/** 对话规则那一格:这条会话此刻用的那一份。 */
export interface ContextRules {
  readonly name: string
  readonly builtin: boolean
}

export interface SessionContextView {
  /** 发过一次请求、手里有那一次的预算(没有就写「第一次发送后才知道各占多少」)。 */
  readonly measured: boolean
  /** 上一次请求送进去多少 token(与读数环同一个数:估算与服务商报的输入里大的那个)。 */
  readonly usedTokens: number | null
  /** 上一次请求各块估算之和(「占这一轮多少」的分母)。 */
  readonly estimatedTokens: number | null
  readonly rules: ContextRules | null
  readonly system: readonly ContextRow[]
  readonly systemTokens: number | null
  readonly turn: readonly ContextRow[]
  /** 每轮附上的现况在上一次请求里一共估多少(历史里每一轮都带着当时那一份)。 */
  readonly turnTokens: number | null
  readonly tools: readonly ContextToolGroup[]
  readonly toolsTokens: number | null
  readonly history: readonly ContextRow[]
  readonly historyTokens: number | null
}

export interface SessionContextRead {
  /** `initial` = 第一次还没答上;之后重读期间旧内容留在屏上(律②)。 */
  readonly phase: 'initial' | 'ready' | 'error'
  readonly view: SessionContextView | undefined
  /** 第一次就没答上时那句原话。 */
  readonly error: string | undefined
}

export interface RequestPreviewRead {
  readonly phase: 'initial' | 'ready' | 'error'
  readonly text: string | undefined
  readonly error: string | undefined
}

export interface SessionContextSlot {
  /** 这条会话此刻的明细;`active` 为假时不问(抽屉收着)。是一只 hook。 */
  readonly useContext: (sessionId: string, active: boolean) => SessionContextRead
  readonly useRequestPreview: (sessionId: string, active: boolean) => RequestPreviewRead
}

export interface SessionContextBackend {
  readonly context?: SessionContextSlot
}

const NONE: SessionContextBackend = {}

const builtNext: { current?: NextSessionContext } = {}

const legacyContext = (): SessionContextBackend => NONE
const nextContext = (): SessionContextBackend => {
  builtNext.current = new NextSessionContext()
  return builtNext.current
}

/** 这台壳用哪一套(判据只在 `backends.ts`)。只许在连通之后问。 */
export function sessionContextBackend(): SessionContextBackend {
  return chooseBackend({ legacy: legacyContext, next: nextContext })
}

/** **HMR 退役**:新后端那一份订着全局流、攥着一族缓存 —— 复用它自己的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
