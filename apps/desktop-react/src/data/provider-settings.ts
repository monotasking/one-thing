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
}

export type ServiceThinkingLevel = 'off' | 'low' | 'medium' | 'high'

/** 一型模型(目录里的读数,加上这个工作区给它配的思考档)。 */
export interface ServiceModel {
  readonly providerId: string
  readonly id: string
  /** 不是正数读作不知道。 */
  readonly contextWindow: number | null
  readonly maxOutput: number | null
  /** 每百万 token 的美元数(订阅那一类记 0)。 */
  readonly price: { readonly input: number; readonly output: number }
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
}

/** 一把 API 钥匙。原文永远不出后端,只有末四位。 */
export interface ServiceKey {
  readonly kind: 'apiKey'
  readonly id: string
  readonly providerId: string
  readonly label: string | null
  readonly last4: string
  readonly disabled: boolean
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
  tierKey(spaceId: string, section: string): string
  poolKey(providerId: string): string
  rowKey(credentialId: string): string
  modelKey(providerId: string, modelId: string): string
  /** 订推送(幂等)。 */
  start(): void
  addKey(spaceId: string, providerId: string, secret: string, label: string): Promise<void>
  removeCredential(spaceId: string, providerId: string, credentialId: string): Promise<void>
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
