import { isProviderEnabledIn, providerFamilyLookupOf } from '@onething/backend-client/model/provider-model'
import { resolveReasoningEffort } from '@shared/reasoning-effort'
import type { ThinkingEffort } from '@shared/ipc/providers'
import type { ProviderFamilyInfo } from '@shared/provider-families'

/**
 * **模型这一面的屏幕形状与纯判据**(S4-b 笔 8 从 `models-source.ts` 原样搬来;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 8)。
 *
 * 新旧两套实现(`models-backend-legacy.ts`、`next/models-next.ts`)都把各自的线上词汇摆成这里的形状,
 * 屏幕(抽屉、药丸、读数环)只认这里的形状;判据(抽屉列谁、此刻是哪一型、思考写哪一档、窗口多大)
 * 两边共用这一份,不写第二份。`models-source.ts` 把这里的名字原样再交出去,消费者的 import 一行不动。
 *
 * 只有一处不是原样:`ModelSelection` 多了一格可缺的 `spaceId`(新后端的目录按空间分,读数要知道去哪个空间的
 * 目录里查;旧后端不填,一律读当前空间,与搬家前逐字同效)。
 */

/** 一家 provider 在屏幕上的全部事实。产地 `providers.list` 的 `ProviderInfo`。 */
export interface ProviderOption {
  id: string
  /** 显示名。空串读作缺席 → 退回用 id 当名字(总比画一个空组头强)。 */
  name: string
  /**
   * 名册下发的家族信息(服务商自述试点 P4)。开关的家族派生要它:家族查询从这一格来,
   * 不再查 `@shared` 里的表。缺席 = 独立成家(自定义家、旧后端)。
   */
  family?: ProviderFamilyInfo
  /**
   * 抽屉里**共一个组头**的那几家的键(S4-c:新后端一家有几种接法时,比如 OpenAI 的 API 钥匙与 ChatGPT 订阅)。
   * 挨着的几组 `section` 相同就只画第一组的组头。缺席 = 自成一组(旧后端一律缺席,抽屉逐字照旧)。
   */
  section?: string
  /** 这一家的行上挂的那枚小标签(共组头时说「这一行走的是哪一种接法」)。缺席 = 不挂。 */
  tag?: string
}

/**
 * 目录里一条模型 —— 屏幕真正用得着的那几格(模态 / 分词器 / 更新日期不投)。
 *
 * 09-05(庚)之前只有 id + 窗口。抽屉长出右栏那张卡之后,**价格与思考档位也上屏了**,
 * 所以它们从「与屏幕无关」变成「这一层的事实」。两者都不再往返一次:
 * 价格早就在目录行里(`pricing`,`priceOf` 是它的唯一读法),思考档位由
 * `models.getWithCapabilities` 顺手带回(后端逐行投的那四格)。
 */
export interface CatalogModel {
  id: string
  /** context_length,缺席回落 top_provider.context_length;两处都没有 = **不知道**。 */
  contextLength: number | null
  /** 每百万 token 的美元数(目录给的就是每百万,`priceOf` 一次换算都不做);null = 不知道。 */
  pricing: { input: number; output: number } | null
  /** 能选的思考档;`null` = 这一型不思考(也含「后端没投过」);`[]` = 只能开关。 */
  thinkingLevels: ThinkingEffort[] | null
  /** 能不能关掉思考。 */
  thinkingToggleable: boolean
  /** 什么参数都不发时服务端思不思考。 */
  thinkingDefaultOn: boolean
  /** 什么档都没设时的有效档;null = 不知道 / 不思考。 */
  thinkingDefaultLevel: ThinkingEffort | null
  thinkingDisabledLevel?: ThinkingEffort | null
  thinkingLevelLabels?: Partial<Record<ThinkingEffort, string>>
  /**
   * 这一行是一型**模型**还是一台**本机 agent**(2026-09-26 用户裁定:agent 不许被画成
   * 普通模型)。判据只有后端那一格 `providerMetadata.acp.agent`,**不读 provider id**;
   * 缺席 = 模型(旧缓存、测试夹具、别的产地都是模型)。
   */
  kind?: 'agent' | 'model'
}

/** 抽屉里的一行 = 目录那条的全部读数 + 它的 id。`contextLength` 为 null = 不画那一格。 */
export interface ModelOption extends Omit<CatalogModel, 'id'> {
  model: string
}

/** 抽屉里的一组。`id` 是 provider id(上行要它),`provider` 是显示名(组头写它)。 */
export interface ProviderGroup {
  id: string
  provider: string
  models: ModelOption[]
  /** 与 `ProviderOption.section` 同一格:挨着的几组相同就共一个组头。缺席 = 自成一组。 */
  section?: string
  /** 与 `ProviderOption.tag` 同一格:这一组每一行挂的小标签。 */
  tag?: string
}

/** 一次选择 = 一对 (provider, model)。`provider` 空串 = 只知道模型名,不知道哪家。 */
export interface ModelSelection {
  provider: string
  model: string
  /**
   * 这一对落在**哪个空间的目录**里(S4-b 笔 8)。新后端的目录、思考档位表都按空间分,一条会话用的是它所在
   * 那个空间的;`useCurrentModelSelection` 按这块面板的会话填上它,读数、思考态、窗口都去那一份里查。
   * 缺席 = 当前空间 —— 旧后端从不填(它的目录本来就按当前空间认格),所以旧那一侧的选择对象与搬家前逐字相同。
   */
  spaceId?: string
}

/**
 * 一家 provider 里、与**这块屏幕**有关的那几格。整份 provider 设置不进这一层:
 * 存整份等于把一堆与屏幕无关的事实(密钥、端点、采样温度)拖进一个会被订阅的地方。
 *
 * 09-05(庚)加了两格思考档位。它们从前正是被这句话挡在外面的「档位」——
 * 挡的理由是「与屏幕无关」,而药丸从这一天起要写「GPT-5.5 · 高」,那句理由
 * 对这两格不再成立。判据没换,成员换了。
 */
export interface ProviderModelPrefs {
  enabled?: boolean
  selectedModels: string[]
  model: string
  /** 逐模型的思考开关(`thinkingByModel`)。缺席 = 没设过,读 profile 的 defaultOn。 */
  thinking: Record<string, boolean>
  /** 逐模型的思考档(`thinkingEffortByModel`)。缺席 = 没设过,读 profile 的 defaultEffort。 */
  thinkingEffort: Record<string, ThinkingEffort>
  // 两张覆盖表(`contextLengthByModel` / `maxOutputByModel`)**不在这里**(§5.5):
  // 覆盖由后端折进目录每行的 `effective`,壳只读结果。
}

export interface ProviderPrefs {
  /** 这个空间的默认那一家(`SpaceProviderSettings.provider`)。空串 = 还没选过。 */
  defaultProvider: string
  /** providerId → 这一家的那几格。 */
  configs: Record<string, ProviderModelPrefs>
}

/**
 * 这一家在抽屉里列哪几个模型 —— 就是用户在设置里勾过的那些
 * (`selectedModels`,与 Vue 壳 `selectedModelsOf` 同一格)。
 *
 * 当前模型即使没被勾过也**排在最前**:它正在跑,抽屉里找不到它会让人以为
 * 自己看错了(Vue 壳 `buildProviderModelOptions` 的同一手)。
 */
export function modelIdsOf(
  prefs: ProviderPrefs,
  providerId: string,
  current: ModelSelection | null,
): string[] {
  const ids = [...(prefs.configs[providerId]?.selectedModels ?? [])]
  if (current && current.provider === providerId && current.model && !ids.includes(current.model)) {
    ids.unshift(current.model)
  }
  return ids
}

/**
 * 抽屉里的分组表 —— **两道闸**,第三道(凭证)的留账写在 models-port.ts 顶部。
 *  ① 开关:`isProviderEnabledIn`(契约层的家族派生,不在这里重写一遍);
 *  ② 有模型可列:一条都列不出来的家不出组头(空组头等于让人点了个寂寞)。
 *
 * 目录还没拉到的家**照样出组**:它的模型 id 来自设置(那一份已经在手上),
 * 少的只是窗口那一格。为了一个次要读数把整组藏起来是更坏的谎。
 */
export function buildProviderGroups(
  providers: readonly ProviderOption[],
  prefs: ProviderPrefs,
  catalog: Readonly<Record<string, CatalogModel[]>>,
  current: ModelSelection | null,
): ProviderGroup[] {
  const groups: ProviderGroup[] = []
  // 家族查询取自名册每条的 `family`(两半里任一半在就答得出完整的家族)。
  const familyOf = providerFamilyLookupOf(providers)
  for (const provider of providers) {
    if (!isProviderEnabledIn(prefs.configs, provider.id, familyOf)) continue
    const ids = modelIdsOf(prefs, provider.id, current)
    if (ids.length === 0) continue
    const models = catalog[provider.id] ?? []
    groups.push({
      id: provider.id,
      provider: provider.name,
      ...(provider.section !== undefined ? { section: provider.section } : {}),
      ...(provider.tag !== undefined ? { tag: provider.tag } : {}),
      models: ids.map((id) => {
        // 目录还没到 / 这条不在目录里 = **一格读数都不知道**(窗口、价格、档位)。
        // 不知道就不画,不编。手填模型是目录里的一条(批 2),它的窗口覆盖由后端折进
        // 那一行的 `effective`(§5.5),这里不再另折。
        const entry = models.find((model) => model.id === id)
        return { model: id, ...readingsOf(entry) }
      }),
    })
  }
  return groups
}

/** 「这条不在目录里」的那一份读数:全体不知道。恒等常量,`readingsOf` 的缺席档。 */
export const UNKNOWN_MODEL_READINGS: Omit<CatalogModel, 'id'> = {
  contextLength: null,
  pricing: null,
  thinkingLevels: null,
  thinkingToggleable: false,
  thinkingDefaultOn: false,
  thinkingDefaultLevel: null,
}

/**
 * 目录条目 → 屏幕上那几格读数。`id` 不在读数里(它是身份,不是读数)。
 *
 * 窗口那一格已经是后端折好的生效值(`toCatalogModels` 读 `effective`,§5.5),
 * 这里一格都不再折。
 */
export function readingsOf(entry: CatalogModel | undefined): Omit<CatalogModel, 'id'> {
  // 缺席 → 交回那个恒等常量(身份不换,照它 memo 的下游不白重渲,律④)。
  if (!entry) return UNKNOWN_MODEL_READINGS
  return {
    contextLength: entry.contextLength,
    pricing: entry.pricing,
    thinkingLevels: entry.thinkingLevels,
    thinkingToggleable: entry.thinkingToggleable,
    thinkingDefaultOn: entry.thinkingDefaultOn,
    thinkingDefaultLevel: entry.thinkingDefaultLevel,
    thinkingDisabledLevel: entry.thinkingDisabledLevel,
    thinkingLevelLabels: entry.thinkingLevelLabels,
    ...(entry.kind === 'agent' ? { kind: 'agent' as const } : {}),
  }
}

/**
 * 默认选择 = 引擎在用户没选过时会用的那一个(**当前空间**那份设置的 `provider` +
 * 那一家的 `model`)。两格缺一 = 没有默认,不编。
 */
export function defaultSelectionOf(prefs: ProviderPrefs): ModelSelection | null {
  const provider = prefs.defaultProvider
  if (!provider) return null
  const model = prefs.configs[provider]?.model ?? ''
  return model ? { provider, model } : null
}

/**
 * 此刻跑的是哪个模型 —— **屏幕唯一的判据**(三层,顺序即事实的新鲜度)。
 *
 * 会话事实那一层要求 `model` 有值;`provider` 允许缺席(老会话可能只有
 * `lastModel`)—— 那时候药丸照样写得出模型名,只是查不到窗口。
 */
export function resolveModelSelection(
  optimistic: Readonly<Record<string, ModelSelection>>,
  sessionId: string | null,
  session: { provider: string | null; model: string | null } | undefined,
  pending: ModelSelection | null,
  prefs: ProviderPrefs,
): ModelSelection | null {
  if (sessionId && optimistic[sessionId]) return optimistic[sessionId]
  if (session?.model) return { provider: session.provider ?? '', model: session.model }
  // 没有会话时,药丸上写的是「下一条新会话会用谁」——与 agent 徽同一条口径。
  if (!sessionId && pending) return pending
  return defaultSelectionOf(prefs)
}

/**
 * ══════════════════════════════════════════════════════════════════════════
 * 思考档位:**屏幕上写什么** 的唯一判据(09-05 庚)
 * ══════════════════════════════════════════════════════════════════════════
 * 它照抄的是**发送链**(`providers/thinking-options.ts` 的
 * `getGenericThinkingOptions`)那三句,不是另立一套:
 *   `thinkingByModel[m] === false` → 明确关掉,请求带 `thinking:'disabled'`;
 *   `=== true`                     → 明确开着,档由 `thinkingEffortByModel[m]` 说,
 *                                    没设就是**一个参数都不发**,服务端用它的缺省档;
 *   缺席                            → 一个参数都不发,开不开与用哪一档全由服务端缺省
 *                                    决定 —— 那正是 profile 的 `defaultOn` / `defaultEffort`。
 * 所以「没设过」这一档屏幕上写的是 profile 的缺省,不是空白,也不是编的:
 * 它是这一发真的会发生的事。
 *
 * 判据只有这一处 —— 药丸(写字)与右栏阶梯(哪一颗按下)读同一个它,
 * 两处各判一次就是两处会漂。
 */
export interface ThinkingState {
  levelLabels?: Partial<Record<ThinkingEffort, string>>
  /** 这一型思不思考。假 = 药丸不写档、右栏不画控件。 */
  supported: boolean
  /** 此刻(以及下一发)到底想不想。 */
  on: boolean
  /** 此刻的有效档;null = 这一型没有档可挑(只有开 / 关)。 */
  level: ThinkingEffort | null
  /** 能选的档。空 = 只有开 / 关。 */
  levels: readonly ThinkingEffort[]
  /** 允不允许「关」。 */
  toggleable: boolean
  /** 用户明确设过没有(阶梯要它区分「按下的是缺省」还是「按下的是我选的」)。 */
  explicit: boolean
}

export const NO_THINKING: ThinkingState = {
  supported: false,
  on: false,
  level: null,
  levels: [],
  toggleable: false,
  explicit: false,
}

export function thinkingStateOf(
  readings: Pick<
    CatalogModel,
    'thinkingLevels' | 'thinkingToggleable' | 'thinkingDefaultOn' | 'thinkingDefaultLevel' |
    'thinkingDisabledLevel' | 'thinkingLevelLabels'
  >,
  config: Pick<ProviderModelPrefs, 'thinking' | 'thinkingEffort'> | undefined,
  modelId: string,
): ThinkingState {
  const levels = readings.thinkingLevels
  if (!levels) return NO_THINKING
  const chosen = config?.thinking?.[modelId]
  const on = !readings.thinkingToggleable || (chosen ?? readings.thinkingDefaultOn)
  const effort = chosen === true ? config?.thinkingEffort?.[modelId] : undefined
  // 一档都没有的型(qwen3.5 / 智谱)只有开 / 关 —— 那时 `level` 恒为 null,
  // 哪怕盘上莫名其妙存着一个档:屏幕不写一个这一型根本不接受的字。
  const requestedLevel = chosen === false && !readings.thinkingToggleable
    ? readings.thinkingDisabledLevel ?? readings.thinkingDefaultLevel
    : effort
  const level = levels.length === 0 ? null : resolveReasoningEffort(
    requestedLevel ?? undefined, levels, readings.thinkingDefaultLevel ?? levels[levels.length - 1],
  )
  return {
    ...(readings.thinkingLevelLabels ? { levelLabels: readings.thinkingLevelLabels } : {}),
    supported: true,
    on,
    level: on ? level : null,
    levels,
    toggleable: readings.thinkingToggleable,
    explicit: chosen !== undefined,
  }
}

/**
 * 这个选择的上下文窗口 = 目录那一行的生效值(`effective.contextLength`,后端折好覆盖,
 * §5.5)。目录没拉到 / 这条不在目录里 / 谁都没说 = null = 不知道。
 */
export function contextWindowOf(
  catalog: Readonly<Record<string, CatalogModel[]>>,
  selection: ModelSelection | null,
): number | null {
  if (!selection?.provider || !selection.model) return null
  return catalog[selection.provider]?.find((m) => m.id === selection.model)?.contextLength ?? null
}

/**
 * 「一格设置都没有」的那一份。恒等常量:缺席时交同一个引用(律④)。
 * **导出是给用例用的** —— 用例手写一个 `{defaultProvider:'',configs:{}}` 就是第二份口径。
 */
export const EMPTY_PREFS: ProviderPrefs = { defaultProvider: '', configs: {} }
