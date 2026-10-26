import type { StoreApi } from 'zustand/vanilla'
import type { AuthFlowState } from '../providers/auth'
import { chooseBackend } from './backends'
import type { AsyncSource, QueryFamily } from './kernel'
import { NextProviderSettings } from './next/provider-settings-next'

/**
 * **「模型服务」页在新后端下的数据层**(S4-c;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)。
 *
 * 它是一门**只有新实现**的业务,与新会话列表(`sessions-sidebar.ts`)同一个形:旧后端下 `providerSettingsBackend()` 答
 * `undefined`,页上照旧画旧的那块面(`providers/components/ProviderSettingsPanel.tsx`,一个字没改);新后端下画
 * `ModelServicesPanel`。两块面共用旧页里抽出来的件(名册、家的头、钥匙池、订阅登录卡、登录流那一屏),新旧差的那几样
 * 由**能力在不在**说:钥匙池不收「换密钥 / 改备注 / 上下移 / 轮换」那几口就不画那几项,收「停用 / 查余额」就画。
 * 判据仍只在 `data/backends.ts` 那一处。
 *
 * 为什么不是「同一块面、两套实现」:旧那一块面是旧词汇写的(家族的坑、勾选型号、覆盖表、计费档位、整份设置写回),
 * 新后端一半没有;在它下面接新后端就得把新记录翻成旧形状 —— 正本 §2 第 5 条不要的那条路。
 *
 * 接缝按壳的领域说话:**接法**(`ServiceProvider`:一家服务商的一种接入,API 钥匙或订阅登录)、**型号**、**钥匙**、
 * **账号**、**档位**(「钥匙是在哪开的」那一类设置)。契约词汇只在 `data/next/` 里出现。
 */

/** 一种接法:一家服务商的一种接入。同一个 `family` 的几种接法在界面上是同一家。 */
export interface ServiceProvider {
  readonly id: string
  /** 给人看的名字(后端那只扩展的名字;自配端点是端点的名字)。 */
  readonly name: string
  /** 归哪一家(服务商自己声明的)。 */
  readonly family: string
  /** API 钥匙,还是用订阅账号在浏览器里登录。 */
  readonly kind: 'apiKey' | 'subscription'
  /** 这家的钥匙查得了余额。 */
  readonly balance: boolean
  /** 这家的设置在哪一节(档位从那一节读);没有是 null。 */
  readonly settings: string | null
  /** 在这个工作区里启用着没有(停用了的不进模型抽屉,用它的会话发不出去)。 */
  readonly enabled: boolean
  /**
   * 「服务地址」那一格:能换的那几家(用钥匙接的内置服务商)是 `{ value: 填的地址,没填 null; fallback: 官方地址 }`;
   * 不能换的(订阅登录走官方地址;自配端点的地址就是它自己的那一格,见 `custom`)、或这台后端不给换,是 null。
   */
  readonly baseUrl: { readonly value: string | null; readonly fallback: string } | null
  /** 用户自己加的端点(名字、地址、钥匙、思考怎么开,能改能删);内置的是 null。 */
  readonly custom: { readonly baseUrl: string; readonly thinkingWire: EndpointThinkingWire } | null
  /** 型号表从哪来、此刻在不在拉;这台后端不去厂商那边拉(没有那一样)是 null。 */
  readonly modelList: ServiceModelSource | null
}

/** 型号表的来处:厂商那边现拉的,还是内置的型号表;拉不到时说为什么(这一页只说一句,不报错)。 */
export interface ServiceModelSource {
  readonly source: 'vendor' | 'catalog'
  /** 上一次拉到的时刻;没拉到过是 null。 */
  readonly fetchedAt: number | null
  readonly refreshing: boolean
  readonly problem: 'no-credentials' | 'rejected' | 'unreachable' | 'failed' | 'empty' | 'unsupported' | null
  readonly httpStatus: number | null
}

/**
 * 一个自定义端点「思考怎么开」:不发;OpenAI 的 `reasoning_effort`(关 / 低 / 中 / 高);千问的 `enable_thinking`;
 * `thinking.type`(智谱、Kimi、DeepSeek、豆包这一路);自己部署的 vLLM / SGLang 的 `chat_template_kwargs.enable_thinking`。
 * 后端按它给这个端点的型号排思考档、发请求时带对应的字段;选「不发」时这个端点的型号都没有思考档。
 */
export const ENDPOINT_THINKING_WIRES = ['none', 'reasoning_effort', 'enable_thinking', 'thinking_type', 'chat_template_kwargs'] as const

export type EndpointThinkingWire = (typeof ENDPOINT_THINKING_WIRES)[number]

/** 加 / 改一个自定义端点时填的那几格。 */
export interface ServiceEndpointForm {
  readonly name: string
  readonly baseUrl: string
  /** 只在加的时候有:进这个端点的钥匙池。空串 = 先不加钥匙。 */
  readonly apiKey: string
  /** 思考怎么开(见 `EndpointThinkingWire`)。 */
  readonly thinkingWire: EndpointThinkingWire
}

export type ServiceThinkingLevel = 'off' | 'low' | 'medium' | 'high'

/** 一型模型(目录里的读数,加上这个工作区给它配的思考档)。 */
export interface ServiceModel {
  readonly providerId: string
  readonly id: string
  /** 不是正数、或厂商没说而资料表里也没有(后端拿缺省值顶着),都读作不知道。 */
  readonly contextWindow: number | null
  readonly maxOutput: number | null
  /** 每百万 token 的美元数(订阅那一类记 0);不知道是 null。 */
  readonly price: { readonly input: number; readonly output: number } | null
  readonly thinking: {
    readonly levels: readonly ServiceThinkingLevel[]
    readonly fallback: ServiceThinkingLevel
    /** 这个工作区给它配的档;null = 没配(用 `fallback`)。 */
    readonly configured: ServiceThinkingLevel | null
  }
}

export interface ServiceCatalog {
  readonly providers: readonly ServiceProvider[]
  readonly models: readonly ServiceModel[]
  /** 这台后端能加自定义端点(那只扩展开着)。 */
  readonly customEndpoints: boolean
  /** 这台后端能按工作区启用 / 停用一家(那只扩展开着)。 */
  readonly toggles: boolean
}

/**
 * 一把钥匙(或一个账号)最近一次因为它自己的问题失败:无效 / 没有权限或被封 / 额度用完 / 被限流,与那一刻。
 * 用它成功一次就没了。
 */
export interface ServiceFailure {
  readonly fault: 'invalid' | 'forbidden' | 'quota' | 'rate-limited'
  readonly at: number
}

/** 一把 API 钥匙。原文永远不出后端,只有末四位。 */
export interface ServiceKey {
  readonly kind: 'apiKey'
  readonly id: string
  readonly providerId: string
  readonly label: string | null
  readonly last4: string
  readonly disabled: boolean
  /** 这家下一次请求先用的就是它(后端说的;缺席 = 后端没说)。 */
  readonly inUse?: boolean
  readonly failure?: ServiceFailure
}

/** 一个订阅账号(浏览器里登录得到的)。 */
export interface ServiceAccount {
  readonly kind: 'subscription'
  readonly id: string
  readonly providerId: string
  /** 邮箱或账号 id。 */
  readonly account: string
  /** 令牌清掉了(退出过 / 刷新令牌失效),要重新登录。 */
  readonly needsLogin: boolean
  readonly disabled: boolean
  readonly inUse?: boolean
  readonly failure?: ServiceFailure
}

export type ServiceCredential = ServiceKey | ServiceAccount

/** 一格档位(「钥匙是在哪开的」那一类,设置节里带标题的枚举键)。 */
export interface ServiceTier {
  readonly section: string
  readonly key: string
  readonly title: string
  /** 一句说明(选错的代价);没有是空串。 */
  readonly note: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly value: string
}

/** 一把钥匙最近一次查余额的结果(点一次查一次,不缓存到别处)。 */
export type ServiceBalance =
  | { readonly state: 'checking' }
  | { readonly state: 'ok'; readonly items: readonly { readonly currency: string; readonly total: string }[]; readonly available: boolean }
  | { readonly state: 'failed'; readonly failure: 'unauthorized' | 'http' | 'network' | 'timeout' | 'malformed' | 'other'; readonly httpStatus: number | null; readonly message: string }

/** 屏上活着的那几格(不进 query 的):登录流、查余额的结果、钥匙池写失败的原话。 */
export interface ProviderSettingsLive {
  /** 接法 id → 那一家此刻的登录流。没有 = 没在登录。 */
  readonly flows: Readonly<Record<string, AuthFlowState>>
  /** 钥匙 id → 最近一次查余额。 */
  readonly balances: Readonly<Record<string, ServiceBalance>>
  /** 接法 id → 钥匙池最近一次写失败的原话(下一次写开始时清掉)。 */
  readonly poolErrors: Readonly<Record<string, string>>
}

export interface ProviderSettingsBackend {
  /** 一个工作区一格目录(键 = 工作区 id)。 */
  readonly catalog: QueryFamily<ServiceCatalog>
  /** 一个工作区一格凭证(钥匙与账号;扩展存的密文不在这里)。 */
  readonly credentials: QueryFamily<readonly ServiceCredential[]>
  /** 一节设置一格档位(键见 `tierKey`)。 */
  readonly tiers: QueryFamily<readonly ServiceTier[]>
  readonly live: StoreApi<ProviderSettingsLive>
  /** 钥匙池那一口写的忙态(键见 `poolKey` / `rowKey`)。 */
  readonly keyWrites: AsyncSource
  /** 思考档(键见 `modelKey`)。 */
  readonly thinkingWrites: AsyncSource
  /** 档位(键 = 那一节的 id)。 */
  readonly tierWrites: AsyncSource
  /** 刷新型号表、改服务地址、启用停用、加改删自定义端点(键见 `providerKey` / `familyKey`,加端点是 `endpoint:new`)。 */
  readonly providerWrites: AsyncSource
  providerKey(kind: 'list' | 'address' | 'endpoint', providerId: string): string
  familyKey(familyId: string): string
  tierKey(spaceId: string, section: string): string
  poolKey(providerId: string): string
  rowKey(credentialId: string): string
  modelKey(providerId: string, modelId: string): string
  /** 订推送(幂等)。 */
  start(): void
  addKey(spaceId: string, providerId: string, secret: string, label: string): Promise<void>
  removeCredential(spaceId: string, providerId: string, credentialId: string): Promise<void>
  /** 换这把钥匙的值(`secret`)或改备注(`label`,空串 = 去掉备注);条目与它的位置不变。 */
  updateKey(spaceId: string, providerId: string, credentialId: string, patch: { readonly secret?: string; readonly label?: string }): Promise<void>
  /** 上移(-1)/ 下移(1)一位:先后就是用的顺序。到顶 / 到底再挪什么都不发。 */
  moveKey(spaceId: string, providerId: string, credentialId: string, delta: -1 | 1): Promise<void>
  setDisabled(spaceId: string, providerId: string, credentialId: string, disabled: boolean): Promise<void>
  checkBalance(spaceId: string, credentialId: string): Promise<void>
  /** 起一次订阅登录;给 `credentialId` 是那一个账号重新登录。 */
  signIn(spaceId: string, providerId: string, credentialId?: string): Promise<void>
  /** 贴回调地址那一格里打的字。 */
  setSignInText(providerId: string, text: string): void
  /** 把贴进来的回调地址交给后端(浏览器跳不回来时)。 */
  submitSignInText(providerId: string): Promise<void>
  cancelSignIn(providerId: string): Promise<void>
  openSignInPage(providerId: string): Promise<void>
  /** 只退出登录:令牌清掉,账号那一行留着标「要重新登录」。 */
  logout(spaceId: string, providerId: string, credentialId: string): Promise<void>
  setThinking(spaceId: string, providerId: string, modelId: string, level: ServiceThinkingLevel | null): Promise<void>
  setTier(spaceId: string, tier: ServiceTier, value: string): Promise<void>
  /** 让后端现在就去厂商那边重拉这一种接法的型号表(拉完目录自己换)。 */
  refreshModels(spaceId: string, providerId: string): Promise<void>
  /** 改服务地址;空串 = 回到官方地址。答存上了、地址不合格(不是 http / https 网址),还是没写成。 */
  setBaseUrl(spaceId: string, providerId: string, baseUrl: string): Promise<'saved' | 'invalid' | 'failed'>
  /** 在这个工作区里启用 / 停用一家(它的几种接法一起)。 */
  setFamilyEnabled(spaceId: string, familyId: string, providerIds: readonly string[], enabled: boolean): Promise<void>
  /** 加一个自定义端点(名字、地址、钥匙);答新端点的接法 id,没加上答 null。 */
  addEndpoint(spaceId: string, form: ServiceEndpointForm): Promise<string | null>
  /** 改自定义端点的名字或地址;答写成了没有。 */
  updateEndpoint(spaceId: string, providerId: string, form: Pick<ServiceEndpointForm, 'name' | 'baseUrl'> & Partial<Pick<ServiceEndpointForm, 'thinkingWire'>>): Promise<boolean>
  /** 删自定义端点(连它的钥匙一起删)。 */
  removeEndpoint(spaceId: string, providerId: string): Promise<void>
  /** 这个工作区的新会话用这一型(与模型抽屉里点一行同一格,`data/next/model-defaults-next.ts`)。 */
  useForNewSessions(spaceId: string, providerId: string, modelId: string): void
  /** 收掉订阅(这只模块被热更换掉时)。 */
  dispose(): void
}

/**
 * 造出来的那一份(热更换掉这只模块时要把它的订阅收掉;一个 `const` 持有器,不是模块级 `let`)。
 * `chooseBackend` 自己按工厂身份记住它,这里只为 dispose 再记一份。
 */
const built: { current?: ProviderSettingsBackend } = {}

/** 模块级常量工厂(`chooseBackend` 按工厂身份记住造出来的那一份)。 */
const nextProviderSettings = (): ProviderSettingsBackend => {
  built.current = new NextProviderSettings()
  return built.current
}

/** 新后端下模型服务页那一份;旧后端下答 `undefined`(调用方画旧的那块面)。只许在连通之后问。 */
export function providerSettingsBackend(): ProviderSettingsBackend | undefined {
  return chooseBackend<ProviderSettingsBackend>({ next: nextProviderSettings })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => built.current?.dispose())
}
