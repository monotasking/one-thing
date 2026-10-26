import { chooseBackend } from './backends'
import type { Mutation } from './kernel'
import { nextToolCatalog } from './next/tool-catalog-next'

/**
 * **这条会话能点名加载的工具**(10-26;输入框 `@` 抽屉里「工具」那一组,`references/kinds/tool.ts`)。也是「这一轮给 AI
 * 带了什么」里「能用的工具」那一节的说明与来源(`session-context.ts`)。
 *
 * 新后端的工具分两种:常驻的(读文件、跑命令……每轮都在工具面上)与按需的(连接器的工具这一类,点名加载过才进工具面,
 * 加载了就一直在)。按需工具可以一只一只点名,也可以按集合点名(一台连接器的全部工具)。
 *
 * ── 能力自述(双数据层的规矩,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)─────────────────
 * 一套实现交不交 `catalog` 这一格,就是「这台后端有没有按需工具这件事」—— 组件只问这一格在不在。旧后端没有,那一套是空的;
 * 新的在 `next/tool-catalog-next.ts`(契约 `session.tools` / `session.loadTools`)。
 *
 * ── 这一格说什么 ───────────────────────────────────────────────────────────
 *  · `useCatalog(sessionId, active)`(hook):这条会话的工具目录;`active` 为假时不问(`@` 抽屉没开就不发请求),
 *    还没问到答 undefined。草稿态(空串)没有会话,恒答 undefined。
 *  · `load`:点名加载(忙态格子 = 会话 id);乐观先把那几项记成加载过,后端不认回滚 + 通知后端原话。
 */

/** 目录里的一项:一只工具,或一个含按需工具的集合。 */
export interface ToolCatalogEntry {
  readonly name: string
  readonly kind: 'tool' | 'set'
  /** 给模型看的说明(集合是空串)。 */
  readonly description: string
  /** 登记它的一方:`core`,或 `ext:<扩展 id>`。 */
  readonly origin: string
  /** 集合展开出的工具(工具是空的)。 */
  readonly members: readonly string[]
  /** 按需的(集合:含按需工具)。只有按需的能点名加载。 */
  readonly onDemand: boolean
  /** 此刻在这条会话的工具面上。 */
  readonly onSurface: boolean
  /** 这条会话加载过它。 */
  readonly loaded: boolean
}

export interface ToolCatalog {
  /** 这条会话能不能按需加载(它的对话规则里有没有「按需加载工具」这一只)。 */
  readonly loadable: boolean
  readonly items: readonly ToolCatalogEntry[]
}

export interface ToolLoad {
  readonly sessionId: string
  readonly names: readonly string[]
}

export interface ToolCatalogSlot {
  readonly useCatalog: (sessionId: string, active: boolean) => ToolCatalog | undefined
  readonly load: Mutation<ToolLoad, void>
}

export interface ToolCatalogBackend {
  readonly catalog?: ToolCatalogSlot
}

const NONE: ToolCatalogBackend = {}

const legacyCatalog = (): ToolCatalogBackend => NONE
const nextCatalog = (): ToolCatalogBackend => nextToolCatalog()

/** 这台壳用哪一套(判据只在 `backends.ts`)。只许在连通之后问。 */
export function toolCatalogBackend(): ToolCatalogBackend {
  return chooseBackend({ legacy: legacyCatalog, next: nextCatalog })
}
