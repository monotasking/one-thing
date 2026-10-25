import type { Mutation, Query } from './kernel'

/**
 * **设置页「已授权」的数据层接缝**(S4-c;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2,交接 U47 A-6
 * 「已授权列表只改界面,这些都在设置里」)。
 *
 * 挑哪一套只在 `permission-grants-source.ts` 的 `permissionGrantsBackend()` 判。
 *
 * 两套后端记下的「替你放过的事」不是同一种东西,所以这里不假装它们是一张表 —— 页面按**节**画,每一节是一格
 * 可选的能力,一套实现交哪几格,页面就画哪几节(与 `files-backend.ts` 同一个形,组件里没有「新后端时怎样」的分支):
 *  · `appGrants` —— 旧后端的应用级许可(「本会话」「本工作目录」「始终允许」记下的那几条,按应用分组、逐条撤);
 *    取数与撤销照旧在 `permission-grants-source.ts`,这一格只说「有这一节」;
 *  · `rules` —— 新后端设置 `permissions` 一节:**放过的命令**(`commandRules`:工作目录的真实路径 → 命令类,
 *    权限卡上点「这几类以后不问」记下的)与**新会话直接动手**(`defaultYolo`);
 *  · `autoConnectors` —— 新后端设置 `mcp` 一节里 `approval: 'auto'` 的那几台(工具不问就用的连接器),能改回先问。
 *    后端没挂连接器那份契约时这一格不交,这一节就不画。
 */

/** 一个工作目录下放过的命令类(组头写目录名,全路径进 Tooltip)。 */
export interface CommandRuleGroup {
  /** 工作目录的真实路径(后端按它记)。 */
  readonly workdir: string
  /** 放过的命令类(`git status`、`ls` …),照后端记下的顺序。 */
  readonly classes: readonly string[]
}

/** `rules` 那一格的事实。 */
export interface PermissionRulesFacts {
  /** 按工作目录排好(路径的字典序,同一个目录永远落在同一个位置)。 */
  readonly commandRules: readonly CommandRuleGroup[]
  /** 新会话一开始就直接动手(不先问)。 */
  readonly defaultYolo: boolean
}

/** 一台不问就用的连接器。 */
export interface AutoConnectorFacts {
  readonly id: string
  readonly name: string
}

export interface PermissionRulesSlot {
  readonly query: Query<PermissionRulesFacts>
  /** 不再放过某个目录下的某一类命令(下次同样的命令又会出卡)。忙态格子 `commandRuleKey(workdir, cls)`。 */
  readonly removeRule: Mutation<{ readonly workdir: string; readonly cls: string }, void>
  readonly setDefaultYolo: Mutation<boolean, void>
}

export interface AutoConnectorsSlot {
  readonly query: Query<readonly AutoConnectorFacts[]>
  /** 把一台改回「调用前先问我」。忙态格子就是它的 id。 */
  readonly askAgain: Mutation<string, void>
}

export interface PermissionGrantsBackend {
  /** 旧后端的应用级许可那一节(取数与撤销在 `permission-grants-source.ts`)。 */
  readonly appGrants?: true
  /** 放过的命令 + 新会话两节。 */
  readonly rules?: PermissionRulesSlot
  /** 不问就用的连接器那一节。 */
  readonly autoConnectors?: AutoConnectorsSlot
}

/** 删一条放过的命令的忙态格子:**唯一词表**(写路记账与钮读账共用)。 */
export function commandRuleKey(workdir: string, cls: string): string {
  return `${workdir}\u0000${cls}`
}
