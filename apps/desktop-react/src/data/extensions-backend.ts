import type { Mutation, Query } from './kernel'

/**
 * **设置页「扩展」的数据层接缝**(S4-c)。只有新后端有扩展这件事,所以只有一套实现 `next/extensions-next.ts`,
 * 由 `extensions-source.ts` 经 `chooseBackend({ next })` 挑(旧后端下答 undefined,页表那一行自述 `nextOnly`,导航里不列)。
 *
 * ── 后端那一侧有什么 ───────────────────────────────────────────────────────
 *  · 契约 `extensions`:每只扩展一行(id、清单里的名字、是不是服务商、档位、状态、熔断账)、`enable`(把熔断停用的那只
 *    重新启用)、信号 `extension.health`;
 *  · 契约 `settings`:按扩展分节的设置(节 id 就是扩展 id),`list` 交各节的值,`get` 另交那一节的 JSON Schema,`patch`
 *    改若干顶层键,信号 `settings.changed`。
 *
 * ── 屏幕上要的形 ───────────────────────────────────────────────────────────
 * 列表只列**功能那一类**:清单自述 `provider` 的扩展(DeepSeek、Kimi、ChatGPT 订阅、自定义端点……)归「模型服务」那一页管,
 * 这里不再列一遍 —— 判据是扩展自己的清单,壳里没有一张服务商名单。一行要的是:名字、它此刻正不正常(`condition`,只在不正常时
 * 上屏)、有没有设置节、开没开(`enabled`)。**开关是设置自述的**:新后端没有「停用整只扩展」的接口,只有自己那一节设置里带
 * 一格布尔 `enabled` 的扩展(自动翻译、工具前审查……)才有开关 —— 判据是那一节的值,不是名单。
 */

export type ExtensionTier = 'builtin' | 'user' | 'dev'

/** 一只扩展此刻正不正常。`ok` 不上屏;其余各说一句人话(后端原话 `reason` 只在详情里给)。 */
export type ExtensionCondition =
  | { readonly kind: 'ok' }
  /** 某一面连续出错,短路到 `until`(过了这一刻就是半开、下一次照常试);`until` 缺席 = 已经在重新试。 */
  | { readonly kind: 'paused'; readonly until: number | null; readonly reason: string | null }
  /** 连续出错,整只停用了(`reenable` 能把它叫回来)。 */
  | { readonly kind: 'stopped'; readonly reason: string | null }
  /** 这台电脑上起不来(缺宿主能力,或它依赖的扩展没起来)。 */
  | { readonly kind: 'unavailable'; readonly reason: string | null }
  /** 没在运行(别的原因)。 */
  | { readonly kind: 'notRunning'; readonly reason: string | null }

export interface ExtensionRowFacts {
  readonly id: string
  /** 清单里的名字(界面先查字典,字典里没有才用它 —— 用户装的扩展只有这一个名字)。 */
  readonly name: string
  readonly tier: ExtensionTier
  readonly condition: ExtensionCondition
  /** 有没有设置节、按什么分(缺席 = 这只扩展没有要设的)。 */
  readonly settings: { readonly scope: 'global' | 'space' } | null
  /** 那一节设置里布尔 `enabled` 那一格的值;那一节没有这一格 = null(行上不画开关)。 */
  readonly enabled: boolean | null
}

/** 一节设置的值与说明(详情页按 schema 画表单)。 */
export interface SettingsSectionFacts {
  readonly id: string
  readonly scope: 'global' | 'space'
  readonly value: Readonly<Record<string, unknown>>
  /** 那一节的 JSON Schema(`settings.get` 原样交的)。 */
  readonly schema: Readonly<Record<string, unknown>>
}

/** 一格设置写在哪个空间:按空间分的节给当前空间,全局节不给。 */
export interface SettingsWriteTarget {
  readonly id: string
  readonly spaceId?: string
}

export interface ExtensionsBackend {
  /** 功能类扩展的列表(一个空间一格:`enabled` 读的是那个空间那一份)。按后端名册的顺序。 */
  rows(spaceId: string): Query<readonly ExtensionRowFacts[]>
  /** 一只扩展的那一节设置(一个空间一格)。 */
  section(id: string, spaceId: string): Query<SettingsSectionFacts>
  /** 开 / 关(写那一节的 `enabled`)。乐观翻,失败回滚并通知。忙态格子是扩展 id。 */
  readonly setEnabled: Mutation<SettingsWriteTarget & { readonly enabled: boolean; readonly viewSpaceId: string }, void>
  /** 改一格设置。乐观改,失败回滚(原话在 mutation 的 `error`,表单画在那一格下面)。忙态格子 `settingKey(id, key)`。 */
  readonly patchSetting: Mutation<SettingsWriteTarget & { readonly key: string; readonly value: unknown; readonly viewSpaceId: string }, void>
  /** 把熔断停用的那只重新启用。忙态格子是扩展 id。 */
  readonly reenable: Mutation<string, void>
}

/** 「这一节有没有开关」认的那一格。 */
export const ENABLED_SETTING_KEY = 'enabled'

/** 改一格设置的忙态格子:**唯一词表**(写路记账与表单读账共用)。 */
export function settingKey(id: string, key: string): string {
  return `${id}\u0000${key}`
}
