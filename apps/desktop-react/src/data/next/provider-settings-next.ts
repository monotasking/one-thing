import { createStore, type StoreApi } from 'zustand/vanilla'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { credentialsContract, type CredentialBalance, type CredentialCard, type CredentialsContract } from '@onething/contract/credentials'
import { modelListContract, type ModelListContract, type ModelListRow } from '@onething/contract/model-list'
import { modelsContract, type ModelCard, type ModelsContract, type ProviderCard } from '@onething/contract/models'
import { openaiCompatibleContract, type CompatibleEndpointCard, type OpenaiCompatibleContract } from '@onething/contract/openai-compatible'
import { providerOptionsContract, type ProviderOptionRow, type ProviderOptionsContract } from '@onething/contract/provider-options'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { backendHas } from '../../platform/backend-capabilities'
import { IDLE_AUTH_FLOW, type AuthFlowState } from '../../providers/auth'
import { hasDesktopHost, openExternal } from '../../platform/open-external'
import { createMutation, createQueryFamily, messageOf } from '../kernel'
import type { Mutation, QueryFamily } from '../kernel'
import type {
  EndpointThinkingWire,
  ProviderSettingsBackend,
  ProviderSettingsLive,
  ServiceBalance,
  ServiceCatalog,
  ServiceCredential,
  ServiceEndpointForm,
  ServiceModel,
  ServiceProvider,
  ServiceThinkingLevel,
  ServiceTier,
} from '../provider-settings'
import { useNewSessionModels } from './model-defaults-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'
import type { NextStreamFeed } from './environment-next'

/**
 * **新后端那一套「模型服务」数据层**(S4-c;接缝 `../provider-settings.ts`,只有新实现,由 `chooseBackend` 交)。
 *
 * ── 取数(三族 query,键里都带工作区)──────────────────────────────────────
 *  · 目录 `models.list({ spaceId, includeDisabled })` → 接法(服务商卡:名字、归哪一家、查不查得了余额、设置在哪一节、
 *    启用着没有)与型号(厂商没说、资料表里也没有的读数读作不知道);哪一种接法是订阅登录看
 *    `credentials.oauthProviders`(登记了登录流程的那几家)。另外三样各是一只扩展的契约,那只扩展开着才问、才画:
 *    服务地址 `providerOptions.list`、型号表从哪来 `modelList.status`、哪几种是用户自己加的端点 `openaiCompatible.endpoints`;
 *    都在这一发里问;
 *  · 凭证 `credentials.list({ spaceId })` → 钥匙与账号(扩展存的密文不在这一页,丢掉);锁着时后端答空;
 *  · 档位 `settings.get({ id: 那一节, spaceId })` → 那一节 JSON Schema 里**带标题的枚举键**(「钥匙是在哪开的」),
 *    选项的人话名在 `options` 里(后端各家扩展自己写的);不带标题的键不画。
 *
 * ── 写(三只 mutation 记忙态,登录流与查余额的结果记在 `live`)──────────────
 *  · 钥匙池:加 / 删 / 停用 / 换值与改备注 / 上下移(`credentials.add / remove / setDisabled / update / move`);加、删、
 *    换值改备注、挪位置记在这一家那一格(钥匙池那条输入条等它的下降沿,挪位置时整池的 ⋯ 一起禁),停用记在那一行那一格。
 *    挪位置先在屏上就地换好顺序(没成就退回),改备注先就地换字,换值答回来的卡当场换上那一行(新尾号、出错记录清掉)
 *    再在后台对账。失败的原话进 `live.poolErrors`,**在忙态落下之前**写进去 —— 钥匙池的输入条按「忙态落下时有没有错」
 *    决定收不收;
 *  · 查余额 `credentials.balance`:点一次查一次,结果(或失败原因码)记在那一行;
 *  · 订阅登录 `credentials.login` → 把授权页交给系统浏览器 → 信号 `credentials.login` 收尾;浏览器跳不回来时把地址栏
 *    里的地址经 `loginComplete` 交回;取消 `loginCancel`;只退出登录 `logout`(账号那一行留着标「要重新登录」);
 *  · 思考档 `models.setThinking`(按工作区、按型号);档位 `settings.patch`;
 *  · 型号表刷新 `modelList.refresh`、服务地址 `providerOptions.setBaseUrl`、启用停用 `providerOptions.setEnabled`(一家的几种
 *    接法一起,先在屏上就地翻过去)、自定义端点 `openaiCompatible.add / update / remove`(加的时候顺手把钥匙
 *    `credentials.add` 进那个端点的池子,删的时候先删它的钥匙):一只 mutation,键按接法 / 按家分格;
 *  · 「新会话用它」写的是本机那一格(`model-defaults-next.ts`),与模型抽屉里点一行同一处。
 *
 * ── 推送 ─────────────────────────────────────────────────────────────────
 *  · `settings.changed`:那个工作区的目录标脏(思考档、档位改了列出来的就不同),是档位那一节就把那一格也标脏;
 *  · `model-list.changed`:那个工作区一家的型号表拉回来了(或开始拉、拉不到):目录标脏;
 *  · `credentials.locked / unlocked / loginRequired / changed`:那个工作区的凭证标脏(`changed` 也在后端自己动了池子时到:
 *    一把钥匙出错换到下一把、出错的那把又成功了 —— 「正在用」与那一行的出错原因就是这样跟上的);`credentials.login`:
 *    登录流换相位;
 *  · 流断过又接上:全部标脏。
 * 自己写完照样自己重读那一格(推送是对账,不是写的回执)。
 */

export interface NextProviderSettingsDeps {
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly credentials: () => Promise<ContractClient<CredentialsContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  /** 自定义端点那份契约;后端没挂它(那只扩展停着)答 null,这一页就不画「自定义端点」。 */
  readonly endpoints: () => Promise<ContractClient<OpenaiCompatibleContract>> | null
  /** 服务商选项(启用停用、服务地址);没挂答 null,这一页就不画开关与「服务地址」。 */
  readonly options: () => Promise<ContractClient<ProviderOptionsContract>> | null
  /** 型号表现拉;没挂答 null,这一页就不画「刷新」与来处那一句。 */
  readonly lists: () => Promise<ContractClient<ModelListContract>> | null
  readonly stream: () => NextStreamFeed
  /** 把授权页交给系统浏览器;答 true = 真的开了(状态句据此二选一)。 */
  readonly openPage: (url: string) => Promise<boolean>
  /** 档位改了之后等后端把那一家换好再重读目录,两次之间的间隔(测试换成 0)。 */
  readonly settleRetryMs: number
}

async function openInBrowser(url: string): Promise<boolean> {
  if (!url || !hasDesktopHost()) return false
  try {
    await openExternal(url)
    return true
  } catch {
    return false
  }
}

const DEFAULT_DEPS: NextProviderSettingsDeps = {
  models: () => nextApi(modelsContract),
  credentials: () => nextApi(credentialsContract),
  settings: () => nextApi(settingsContract),
  endpoints: () => (backendHas(openaiCompatibleContract.id) ? nextApi(openaiCompatibleContract) : null),
  options: () => (backendHas(providerOptionsContract.id) ? nextApi(providerOptionsContract) : null),
  lists: () => (backendHas(modelListContract.id) ? nextApi(modelListContract) : null),
  stream: nextStream,
  openPage: openInBrowser,
  settleRetryMs: 200,
}

/** 档位改完重读目录最多几次(后端换实例是异步的,改完那一刻列出来的可能还是旧那一份)。 */
const TIER_SETTLE_TRIES = 5

/* ── 纯判据:新词汇 → 壳的形状 ──────────────────────────────────────────── */

const LEVELS: ReadonlySet<string> = new Set(['off', 'low', 'medium', 'high'])

function levelOf(value: unknown): ServiceThinkingLevel | null {
  return typeof value === 'string' && LEVELS.has(value) ? (value as ServiceThinkingLevel) : null
}

/** 目录那一发里另外三样(各是一只扩展的;那只扩展没开是 null)。 */
export interface ServiceCatalogExtras {
  readonly endpoints: readonly CompatibleEndpointCard[] | null
  readonly options: readonly ProviderOptionRow[] | null
  readonly lists: readonly ModelListRow[] | null
}

const NO_EXTRAS: ServiceCatalogExtras = { endpoints: null, options: null, lists: null }

/**
 * 服务商卡 → 接法。订阅那一类是登记了登录流程的那几家;自定义端点是 `openaiCompatible.endpoints` 列着的那几家;
 * 服务地址与型号表的来处照那两只扩展答的那一行(没有那一行就不画那一格)。
 */
export function serviceProviderOf(card: ProviderCard, oauth: ReadonlySet<string>, extras: ServiceCatalogExtras = NO_EXTRAS): ServiceProvider {
  const endpoint = extras.endpoints?.find((one) => one.id === card.id)
  const option = extras.options?.find((one) => one.providerId === card.id)
  const list = extras.lists?.find((one) => one.providerId === card.id)
  return {
    id: card.id,
    name: card.name || card.id,
    family: card.family || card.id,
    kind: oauth.has(card.id) ? 'subscription' : 'apiKey',
    balance: card.balance,
    settings: card.settings,
    enabled: card.enabled,
    baseUrl: option?.baseUrl ?? null,
    custom: endpoint === undefined ? null : { baseUrl: endpoint.baseUrl, thinkingWire: endpoint.thinkingWire },
    modelList: list === undefined ? null : { source: list.source, fetchedAt: list.fetchedAt, refreshing: list.refreshing, problem: list.problem, httpStatus: list.httpStatus },
  }
}

export function serviceModelOf(card: ModelCard): ServiceModel {
  const estimated = new Set(card.estimated)
  return {
    providerId: card.providerId,
    id: card.id,
    contextWindow: card.contextWindow > 0 && !estimated.has('contextWindow') ? card.contextWindow : null,
    maxOutput: card.maxOutputTokens > 0 && !estimated.has('maxOutputTokens') ? card.maxOutputTokens : null,
    price: estimated.has('price') ? null : { input: card.pricePerMillionTokens.input, output: card.pricePerMillionTokens.output },
    thinking: {
      levels: card.thinking.levels.filter((level): level is ServiceThinkingLevel => levelOf(level) !== null),
      fallback: levelOf(card.thinking.default) ?? 'off',
      configured: levelOf(card.thinking.configured),
    },
  }
}

export function serviceCatalogOf(
  list: { providers: readonly ProviderCard[]; models: readonly ModelCard[] },
  oauth: ReadonlySet<string>,
  extras: ServiceCatalogExtras = NO_EXTRAS,
): ServiceCatalog {
  return {
    providers: list.providers.map((card) => serviceProviderOf(card, oauth, extras)),
    models: list.models.map(serviceModelOf),
    customEndpoints: extras.endpoints !== null,
    toggles: extras.options !== null,
  }
}

/** 凭证卡 → 钥匙 / 账号。扩展存的密文(`secret`)不在这一页。 */
export function serviceCredentialsOf(cards: readonly CredentialCard[]): ServiceCredential[] {
  return cards.flatMap((card) => {
    const one = serviceCredentialOf(card)
    return one ? [one] : []
  })
}

/** 一张凭证卡 → 钥匙 / 账号;`inUse` 与 `failure` 后端带了才带(没带 = 后端没说)。密文答 null。 */
export function serviceCredentialOf(card: CredentialCard): ServiceCredential | null {
  if (card.kind === 'secret') return null
  const health = {
    ...(card.inUse === undefined ? {} : { inUse: card.inUse }),
    ...(card.failure ? { failure: { fault: card.failure.fault, at: card.failure.at } } : {}),
  }
  if (card.kind === 'apiKey') return { kind: 'apiKey', id: card.id, providerId: card.providerId, label: card.label, last4: card.last4, disabled: card.disabled, ...health }
  return { kind: 'subscription', id: card.id, providerId: card.providerId, account: card.account, needsLogin: card.needsLogin, disabled: card.disabled, ...health }
}

/**
 * 这一家那几条按先后,把 `credentialId` 挪一位之后的顺序(上移 -1、下移 1);挪不动(到顶 / 到底 / 不在里面)答 null。
 * 答的是那一条在这一家里的新下标与整页凭证的新顺序(别家的位置不动),乐观更新与发给后端的 `index` 都读它。
 */
export function movedCredentials(list: readonly ServiceCredential[], providerId: string, credentialId: string, delta: -1 | 1): { index: number; list: ServiceCredential[] } | null {
  const siblings = list.filter((one) => one.providerId === providerId)
  const from = siblings.findIndex((one) => one.id === credentialId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= siblings.length) return null
  const reordered = siblings.slice()
  ;[reordered[from], reordered[to]] = [reordered[to]!, reordered[from]!]
  let cursor = 0
  return { index: to, list: list.map((one) => (one.providerId === providerId ? reordered[cursor++]! : one)) }
}

/** 一节设置的 JSON Schema 与当前值 → 那一节里能画的档位(带标题的枚举键;选项名缺了就照写值)。 */
export function serviceTiersOf(section: string, schema: Record<string, unknown>, value: Record<string, unknown>): ServiceTier[] {
  const properties = schema.properties
  if (!properties || typeof properties !== 'object') return []
  const tiers: ServiceTier[] = []
  for (const [key, raw] of Object.entries(properties as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const field = raw as { title?: unknown; description?: unknown; enum?: unknown; options?: unknown; default?: unknown }
    if (typeof field.title !== 'string' || !field.title || !Array.isArray(field.enum)) continue
    const values = field.enum.filter((one): one is string => typeof one === 'string')
    if (values.length < 2) continue
    const names = field.options && typeof field.options === 'object' ? (field.options as Record<string, unknown>) : {}
    const current = typeof value[key] === 'string' ? (value[key] as string) : typeof field.default === 'string' ? field.default : values[0]!
    tiers.push({
      section,
      key,
      title: field.title,
      note: typeof field.description === 'string' ? field.description : '',
      options: values.map((one) => ({ value: one, label: typeof names[one] === 'string' && names[one] ? (names[one] as string) : one })),
      value: current,
    })
  }
  return tiers
}

/** 查余额的答案 → 那一行记的结果。 */
export function serviceBalanceOf(answer: CredentialBalance): ServiceBalance {
  if (answer.state === 'ok') return { state: 'ok', available: answer.available, items: answer.items.map((item) => ({ currency: item.currency, total: item.total })) }
  return { state: 'failed', failure: answer.failure, httpStatus: answer.httpStatus, message: '' }
}

interface FlowSignal {
  readonly flowId: string
  readonly spaceId: string
  readonly providerId: string
  readonly phase: string
  readonly error: string | null
}

function flowSignalOf(payload: unknown): FlowSignal | null {
  if (!payload || typeof payload !== 'object') return null
  const raw = payload as Record<string, unknown>
  if (typeof raw.flowId !== 'string' || typeof raw.providerId !== 'string' || typeof raw.phase !== 'string' || typeof raw.spaceId !== 'string') return null
  return { flowId: raw.flowId, spaceId: raw.spaceId, providerId: raw.providerId, phase: raw.phase, error: typeof raw.error === 'string' ? raw.error : null }
}

function spaceOf(payload: unknown): string | null {
  const spaceId = (payload as { spaceId?: unknown } | null)?.spaceId
  return typeof spaceId === 'string' ? spaceId : null
}

/** 钥匙池那一口写的几种。 */
type KeyWrite =
  | { readonly kind: 'add'; readonly spaceId: string; readonly providerId: string; readonly secret: string; readonly label: string }
  | { readonly kind: 'remove'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly pool: boolean }
  | { readonly kind: 'disable'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly disabled: boolean }
  | { readonly kind: 'logout'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string }
  | { readonly kind: 'update'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly secret?: string; readonly label?: string }
  | { readonly kind: 'move'; readonly spaceId: string; readonly providerId: string; readonly credentialId: string; readonly index: number; readonly order: readonly ServiceCredential[] }

interface ThinkingWrite {
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
  readonly level: ServiceThinkingLevel | null
}

interface TierWrite {
  readonly spaceId: string
  readonly tier: ServiceTier
  readonly value: string
}

/** 「这一家」那几口写:刷新型号表、服务地址、启用停用、自定义端点的加改删。 */
type ProviderWrite =
  | { readonly kind: 'refresh'; readonly spaceId: string; readonly providerId: string }
  | { readonly kind: 'address'; readonly spaceId: string; readonly providerId: string; readonly baseUrl: string | null }
  | { readonly kind: 'enabled'; readonly spaceId: string; readonly familyId: string; readonly providerIds: readonly string[]; readonly enabled: boolean }
  | { readonly kind: 'endpoint-add'; readonly spaceId: string; readonly form: ServiceEndpointForm }
  | { readonly kind: 'endpoint-update'; readonly spaceId: string; readonly providerId: string; readonly name: string; readonly baseUrl: string; readonly thinkingWire?: EndpointThinkingWire }
  | { readonly kind: 'endpoint-remove'; readonly spaceId: string; readonly providerId: string }

/** 地址不合格是这一格自己要说的话,不算「没写成」(它不回滚任何东西)。 */
const ADDRESS_INVALID = 'invalid'

/** 这一口要的那份契约;后端没挂它就说清是哪一样(按钮本来不画,走到这里是有人绕过了能力判断)。 */
function required<T>(client: Promise<T> | null, what: string): Promise<T> {
  if (client === null) throw new Error(`这台后端没有开「${what}」`)
  return client
}

function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : null
}

/** 先在屏上把这一家的几种接法翻成启用 / 停用(没写成由 mutation 退回)。 */
function withEnabled(catalog: ServiceCatalog | undefined, providerIds: readonly string[], enabled: boolean): ServiceCatalog | undefined {
  if (!catalog) return catalog
  const ids = new Set(providerIds)
  return { ...catalog, providers: catalog.providers.map((one) => (ids.has(one.id) ? { ...one, enabled } : one)) }
}

const EMPTY_LIVE: ProviderSettingsLive = { flows: {}, balances: {}, poolErrors: {} }

/* ── 实现 ──────────────────────────────────────────────────────────────── */

export class NextProviderSettings implements ProviderSettingsBackend {
  readonly #deps: NextProviderSettingsDeps
  readonly catalog: QueryFamily<ServiceCatalog>
  readonly credentials: QueryFamily<readonly ServiceCredential[]>
  readonly tiers: QueryFamily<readonly ServiceTier[]>
  readonly live: StoreApi<ProviderSettingsLive> = createStore<ProviderSettingsLive>(() => EMPTY_LIVE)
  readonly keyWrites: Mutation<KeyWrite, unknown>
  readonly thinkingWrites: Mutation<ThinkingWrite, unknown>
  readonly tierWrites: Mutation<TierWrite, unknown>
  readonly providerWrites: Mutation<ProviderWrite, unknown>
  #offs: Array<() => void> | undefined

  constructor(deps: NextProviderSettingsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.catalog = createQueryFamily<ServiceCatalog>('providers.next.catalog', async (ctx) => {
      const spaceId = ctx.key
      const [endpoints, options, lists] = [deps.endpoints(), deps.options(), deps.lists()]
      const [list, oauth, custom, rows, sources] = await Promise.all([
        (await deps.models()).queries.list({ spaceId, includeDisabled: true }),
        (await deps.credentials()).queries.oauthProviders({}),
        endpoints === null ? null : endpoints.then((api) => api.queries.endpoints({ spaceId })).then((answer) => answer.endpoints),
        options === null ? null : options.then((api) => api.queries.list({ spaceId })).then((answer) => answer.providers),
        lists === null ? null : lists.then((api) => api.queries.status({ spaceId })).then((answer) => answer.providers),
      ])
      return serviceCatalogOf(list, new Set(oauth), { endpoints: custom, options: rows, lists: sources })
    })
    this.credentials = createQueryFamily<readonly ServiceCredential[]>('providers.next.credentials', async (ctx) =>
      serviceCredentialsOf(await (await deps.credentials()).queries.list({ spaceId: ctx.key })),
    )
    this.tiers = createQueryFamily<readonly ServiceTier[]>('providers.next.tiers', async (ctx) => {
      const [spaceId, section] = ctx.key.split('\u0000')
      const answer = await (await deps.settings()).queries.get({ id: section!, spaceId: spaceId! })
      return serviceTiersOf(section!, answer.schema, answer.value)
    })

    this.keyWrites = createMutation<KeyWrite, unknown>('providers.next.keys', {
      key: (input) => (input.kind === 'add' || input.kind === 'update' || input.kind === 'move' || (input.kind === 'remove' && input.pool) ? this.poolKey(input.providerId) : this.rowKey(input.credentialId)),
      run: async (input) => {
        this.#setPoolError(input.providerId, undefined)
        try {
          const api = await deps.credentials()
          if (input.kind === 'add') return await api.commands.add({ providerId: input.providerId, secret: input.secret, ...(input.label.trim() ? { label: input.label.trim() } : {}), spaceId: input.spaceId })
          if (input.kind === 'remove') return await api.commands.remove({ id: input.credentialId, spaceId: input.spaceId })
          if (input.kind === 'disable') return await api.commands.setDisabled({ id: input.credentialId, disabled: input.disabled, spaceId: input.spaceId })
          if (input.kind === 'update') {
            const patch = { ...(input.secret === undefined ? {} : { secret: input.secret }), ...(input.label === undefined ? {} : { label: input.label }) }
            return await api.commands.update({ id: input.credentialId, ...patch, spaceId: input.spaceId })
          }
          if (input.kind === 'move') return await api.commands.move({ id: input.credentialId, index: input.index, spaceId: input.spaceId })
          return await api.commands.logout({ id: input.credentialId, spaceId: input.spaceId })
        } catch (error) {
          // 原话**在忙态落下之前**记上:钥匙池的输入条按「落下那一刻有没有错」决定收不收。
          this.#setPoolError(input.providerId, messageOf(error))
          throw error
        }
      },
      optimistic: (input) => {
        const credentials = this.credentials.get(input.spaceId)
        if (input.kind === 'disable') return credentials.patch((prev) => prev?.map((one) => (one.id === input.credentialId ? { ...one, disabled: input.disabled } : one)))
        if (input.kind === 'move') return credentials.patch(() => input.order)
        if (input.kind === 'update' && input.secret === undefined && input.label !== undefined) {
          const label = input.label.trim() || null
          return credentials.patch((prev) => prev?.map((one) => (one.id === input.credentialId && one.kind === 'apiKey' ? { ...one, label } : one)))
        }
      },
      settle: (result, input) => {
        const credentials = this.credentials.get(input.spaceId)
        // 改值那一发答回来的就是改完的卡:先就地换上这一行(新尾号、出错记录清掉),再在后台对账 —— 输入条收起的那一刻屏上已经是新值。
        const card = input.kind === 'update' && result && typeof result === 'object' ? serviceCredentialOf(result as CredentialCard) : null
        if (card) credentials.patch((prev) => prev?.map((one) => (one.id === card.id ? card : one)))
        void credentials.refetch()
      },
    })

    this.thinkingWrites = createMutation<ThinkingWrite, unknown>('providers.next.thinking', {
      key: (input) => this.modelKey(input.providerId, input.modelId),
      optimistic: (input) =>
        this.catalog.get(input.spaceId).patch((prev) =>
          prev && {
            ...prev,
            models: prev.models.map((model) =>
              model.providerId === input.providerId && model.id === input.modelId ? { ...model, thinking: { ...model.thinking, configured: input.level } } : model,
            ),
          },
        ),
      run: async (input) => (await deps.models()).commands.setThinking({ providerId: input.providerId, modelId: input.modelId, level: input.level, spaceId: input.spaceId }),
      settle: (card, input) => {
        const configured = levelOf((card as ModelCard).thinking.configured)
        this.catalog.get(input.spaceId).patch((prev) =>
          prev && {
            ...prev,
            models: prev.models.map((model) =>
              model.providerId === input.providerId && model.id === input.modelId ? { ...model, thinking: { ...model.thinking, configured } } : model,
            ),
          },
        )
      },
    })

    this.tierWrites = createMutation<TierWrite, unknown>('providers.next.tier', {
      key: (input) => input.tier.section,
      optimistic: (input) =>
        this.tiers.get(this.tierKey(input.spaceId, input.tier.section)).patch((prev) =>
          prev?.map((tier) => (tier.key === input.tier.key ? { ...tier, value: input.value } : tier)),
        ),
      run: async (input) => (await deps.settings()).commands.patch({ id: input.tier.section, patch: { [input.tier.key]: input.value }, spaceId: input.spaceId }),
      settle: (_result, input) => {
        void this.#refetchCatalogUntilChanged(input.spaceId)
      },
    })

    this.providerWrites = createMutation<ProviderWrite, unknown>('providers.next.provider', {
      key: (input) => {
        if (input.kind === 'refresh') return this.providerKey('list', input.providerId)
        if (input.kind === 'address') return this.providerKey('address', input.providerId)
        if (input.kind === 'enabled') return this.familyKey(input.familyId)
        if (input.kind === 'endpoint-add') return 'endpoint:new'
        return this.providerKey('endpoint', input.providerId)
      },
      optimistic: (input) => {
        if (input.kind !== 'enabled') return
        return this.catalog.get(input.spaceId).patch((prev) => withEnabled(prev, input.providerIds, input.enabled))
      },
      run: (input) => this.#writeProvider(input),
      settle: (_result, input) => {
        void this.catalog.get(input.spaceId).refetch()
        if (input.kind === 'endpoint-add' || input.kind === 'endpoint-remove') void this.credentials.get(input.spaceId).refetch()
      },
    })
  }

  providerKey(kind: 'list' | 'address' | 'endpoint', providerId: string): string {
    return `${kind}:${providerId}`
  }

  familyKey(familyId: string): string {
    return `family:${familyId}`
  }

  tierKey(spaceId: string, section: string): string {
    return `${spaceId}\u0000${section}`
  }

  poolKey(providerId: string): string {
    return `pool:${providerId}`
  }

  rowKey(credentialId: string): string {
    return `row:${credentialId}`
  }

  modelKey(providerId: string, modelId: string): string {
    return `${providerId}\u0000${modelId}`
  }

  start(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    const credentialsOf = (payload: unknown): void => {
      const spaceId = spaceOf(payload)
      if (spaceId) this.credentials.invalidate(spaceId)
      else this.credentials.invalidate()
    }
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        const spaceId = spaceOf(payload)
        const id = (payload as { id?: unknown } | null)?.id
        if (spaceId) this.catalog.invalidate(spaceId)
        else this.catalog.invalidate()
        if (typeof id === 'string') {
          for (const key of this.tiers.keys()) {
            const [space, section] = key.split('\u0000')
            if (section === id && (spaceId === null || space === spaceId)) this.tiers.invalidate(key)
          }
        }
      }),
      stream.onSignal('model-list.changed', (payload) => {
        const spaceId = spaceOf(payload)
        if (spaceId) this.catalog.invalidate(spaceId)
        else this.catalog.invalidate()
      }),
      stream.onSignal('credentials.locked', credentialsOf),
      stream.onSignal('credentials.unlocked', credentialsOf),
      stream.onSignal('credentials.loginRequired', credentialsOf),
      stream.onSignal('credentials.changed', credentialsOf),
      stream.onSignal('credentials.login', (payload) => this.#onFlowSignal(payload)),
      stream.onReady(({ first }) => {
        if (first) return
        this.catalog.invalidate()
        this.credentials.invalidate()
        this.tiers.invalidate()
      }),
    ]
  }

  async addKey(spaceId: string, providerId: string, secret: string, label: string): Promise<void> {
    const trimmed = secret.trim()
    if (!trimmed) return
    await this.keyWrites.run({ kind: 'add', spaceId, providerId, secret: trimmed, label })
  }

  async removeCredential(spaceId: string, providerId: string, credentialId: string): Promise<void> {
    const pool = this.credentials.get(spaceId).get().data?.some((one) => one.id === credentialId && one.kind === 'apiKey') ?? false
    await this.keyWrites.run({ kind: 'remove', spaceId, providerId, credentialId, pool })
  }

  async setDisabled(spaceId: string, providerId: string, credentialId: string, disabled: boolean): Promise<void> {
    await this.keyWrites.run({ kind: 'disable', spaceId, providerId, credentialId, disabled })
  }

  async updateKey(spaceId: string, providerId: string, credentialId: string, patch: { readonly secret?: string; readonly label?: string }): Promise<void> {
    const secret = patch.secret?.trim()
    if (secret !== undefined && !secret) return
    await this.keyWrites.run({ kind: 'update', spaceId, providerId, credentialId, ...(secret === undefined ? {} : { secret }), ...(patch.label === undefined ? {} : { label: patch.label }) })
  }

  async moveKey(spaceId: string, providerId: string, credentialId: string, delta: -1 | 1): Promise<void> {
    const moved = movedCredentials(this.credentials.get(spaceId).get().data ?? [], providerId, credentialId, delta)
    if (!moved) return
    await this.keyWrites.run({ kind: 'move', spaceId, providerId, credentialId, index: moved.index, order: moved.list })
  }

  async logout(spaceId: string, providerId: string, credentialId: string): Promise<void> {
    await this.keyWrites.run({ kind: 'logout', spaceId, providerId, credentialId })
  }

  async checkBalance(spaceId: string, credentialId: string): Promise<void> {
    if (this.live.getState().balances[credentialId]?.state === 'checking') return
    this.#setBalance(credentialId, { state: 'checking' })
    try {
      const answer = await (await this.#deps.credentials()).queries.balance({ credentialId, spaceId })
      this.#setBalance(credentialId, serviceBalanceOf(answer))
    } catch (error) {
      this.#setBalance(credentialId, { state: 'failed', failure: 'other', httpStatus: null, message: messageOf(error) })
    }
  }

  async signIn(spaceId: string, providerId: string, credentialId?: string): Promise<void> {
    const current = this.live.getState().flows[providerId]
    if (current?.busy) return
    const target = { spaceId, ...(credentialId ? { entryId: credentialId } : {}) }
    this.#setFlow(providerId, { ...IDLE_AUTH_FLOW, kind: 'browser', busy: true, callbackPaste: true, target, browser: { authUrl: '' } })
    try {
      const started = await (await this.#deps.credentials()).commands.login({ providerId, ...(credentialId ? { credentialId } : {}), spaceId })
      this.#setFlow(providerId, { ...IDLE_AUTH_FLOW, kind: 'browser', flowId: started.flowId, callbackPaste: true, target, browser: { authUrl: started.url } })
      const opened = await this.#deps.openPage(started.url)
      this.#patchFlow(providerId, started.flowId, { opened })
    } catch (error) {
      this.#setFlow(providerId, { ...IDLE_AUTH_FLOW, error: messageOf(error) })
    }
  }

  setSignInText(providerId: string, text: string): void {
    const flow = this.live.getState().flows[providerId]
    if (!flow?.flowId) return
    this.#patchFlow(providerId, flow.flowId, { code: text, error: undefined })
  }

  async submitSignInText(providerId: string): Promise<void> {
    const flow = this.live.getState().flows[providerId]
    const callbackUrl = flow?.code.trim() ?? ''
    if (!flow?.flowId || flow.busy || flow.ended || !callbackUrl) return
    const flowId = flow.flowId
    this.#patchFlow(providerId, flowId, { busy: true, error: undefined })
    try {
      await (await this.#deps.credentials()).commands.loginComplete({ flowId, callbackUrl })
      this.#finishFlow(providerId, flowId, flow.target?.spaceId)
    } catch (error) {
      this.#patchFlow(providerId, flowId, { busy: false, error: messageOf(error) })
    }
  }

  async cancelSignIn(providerId: string): Promise<void> {
    const flow = this.live.getState().flows[providerId]
    this.#setFlow(providerId, undefined)
    if (!flow?.flowId || flow.ended) return
    try {
      await (await this.#deps.credentials()).commands.loginCancel({ flowId: flow.flowId })
    } catch {
      // 已经结束了(LOGIN_FLOW_NOT_FOUND)= 本来就没什么可取消的。
    }
  }

  async openSignInPage(providerId: string): Promise<void> {
    const flow = this.live.getState().flows[providerId]
    const url = flow?.browser?.authUrl ?? ''
    if (!url || !flow?.flowId) return
    try {
      await openExternal(url)
      this.#patchFlow(providerId, flow.flowId, { opened: true })
    } catch {
      // 开不了(这台客户端没有系统浏览器那一口):链接还在屏上,复制出去开。
    }
  }

  async setThinking(spaceId: string, providerId: string, modelId: string, level: ServiceThinkingLevel | null): Promise<void> {
    await this.thinkingWrites.run({ spaceId, providerId, modelId, level })
  }

  async setTier(spaceId: string, tier: ServiceTier, value: string): Promise<void> {
    if (tier.value === value) return
    await this.tierWrites.run({ spaceId, tier, value })
  }

  async refreshModels(spaceId: string, providerId: string): Promise<void> {
    await this.providerWrites.run({ kind: 'refresh', spaceId, providerId })
  }

  async setBaseUrl(spaceId: string, providerId: string, baseUrl: string): Promise<'saved' | 'invalid' | 'failed'> {
    const trimmed = baseUrl.trim()
    const result = await this.providerWrites.run({ kind: 'address', spaceId, providerId, baseUrl: trimmed || null })
    if (result === undefined) return 'failed'
    return result === ADDRESS_INVALID ? 'invalid' : 'saved'
  }

  async setFamilyEnabled(spaceId: string, familyId: string, providerIds: readonly string[], enabled: boolean): Promise<void> {
    if (providerIds.length === 0) return
    await this.providerWrites.run({ kind: 'enabled', spaceId, familyId, providerIds, enabled })
  }

  async addEndpoint(spaceId: string, form: ServiceEndpointForm): Promise<string | null> {
    const result = await this.providerWrites.run({ kind: 'endpoint-add', spaceId, form })
    return typeof result === 'string' ? result : null
  }

  async updateEndpoint(spaceId: string, providerId: string, form: Pick<ServiceEndpointForm, 'name' | 'baseUrl'> & Partial<Pick<ServiceEndpointForm, 'thinkingWire'>>): Promise<boolean> {
    return (await this.providerWrites.run({
      kind: 'endpoint-update', spaceId, providerId, name: form.name.trim(), baseUrl: form.baseUrl.trim(),
      ...(form.thinkingWire === undefined ? {} : { thinkingWire: form.thinkingWire }),
    })) !== undefined
  }

  async removeEndpoint(spaceId: string, providerId: string): Promise<void> {
    await this.providerWrites.run({ kind: 'endpoint-remove', spaceId, providerId })
  }

  useForNewSessions(spaceId: string, providerId: string, modelId: string): void {
    useNewSessionModels.getState().remember(spaceId, { providerId, modelId })
  }

  dispose(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.catalog.reset()
    this.credentials.reset()
    this.tiers.reset()
    this.keyWrites.reset()
    this.thinkingWrites.reset()
    this.tierWrites.reset()
    this.providerWrites.reset()
    this.live.setState(EMPTY_LIVE, true)
  }

  /* ── 内部 ──────────────────────────────────────────────────────────── */

  async #writeProvider(input: ProviderWrite): Promise<unknown> {
    if (input.kind === 'refresh') return (await required(this.#deps.lists(), '型号表现拉')).commands.refresh({ providerId: input.providerId, spaceId: input.spaceId })
    if (input.kind === 'address') {
      try {
        return await (await required(this.#deps.options(), '服务商选项')).commands.setBaseUrl({ providerId: input.providerId, baseUrl: input.baseUrl, spaceId: input.spaceId })
      } catch (error) {
        if (codeOf(error) === 'BASE_URL_INVALID') return ADDRESS_INVALID
        throw error
      }
    }
    if (input.kind === 'enabled') {
      const options = await required(this.#deps.options(), '服务商选项')
      for (const providerId of input.providerIds) await options.commands.setEnabled({ providerId, enabled: input.enabled, spaceId: input.spaceId })
      return true
    }
    const api = await required(this.#deps.endpoints(), '自定义端点')
    if (input.kind === 'endpoint-add') {
      const card = await api.commands.add({ name: input.form.name.trim(), baseUrl: input.form.baseUrl.trim(), thinkingWire: input.form.thinkingWire, spaceId: input.spaceId })
      const secret = input.form.apiKey.trim()
      // 钥匙进那个端点的池子:有了钥匙后端自己去它的 /models 拉型号。
      if (secret) await (await this.#deps.credentials()).commands.add({ providerId: card.id, secret, spaceId: input.spaceId })
      return card.id
    }
    if (input.kind === 'endpoint-update') {
      return api.commands.update({ id: input.providerId, name: input.name, baseUrl: input.baseUrl, ...(input.thinkingWire === undefined ? {} : { thinkingWire: input.thinkingWire }), spaceId: input.spaceId })
    }
    const credentials = await this.#deps.credentials()
    // 先删它的钥匙再删端点:反过来的话,端点没了、钥匙还在池子里,这一页上再也看不到它们。
    const keys = (await credentials.queries.list({ spaceId: input.spaceId })).filter((card) => card.kind !== 'secret' && card.providerId === input.providerId)
    for (const key of keys) await credentials.commands.remove({ id: key.id, spaceId: input.spaceId })
    return api.commands.remove({ id: input.providerId, spaceId: input.spaceId })
  }

  #setPoolError(providerId: string, message: string | undefined): void {
    this.live.setState((state) => {
      if (state.poolErrors[providerId] === message) return state
      const poolErrors = { ...state.poolErrors }
      if (message === undefined) delete poolErrors[providerId]
      else poolErrors[providerId] = message
      return { poolErrors }
    })
  }

  #setBalance(credentialId: string, balance: ServiceBalance): void {
    this.live.setState((state) => ({ balances: { ...state.balances, [credentialId]: balance } }))
  }

  #setFlow(providerId: string, flow: AuthFlowState | undefined): void {
    this.live.setState((state) => {
      const flows = { ...state.flows }
      if (flow === undefined) delete flows[providerId]
      else flows[providerId] = flow
      return { flows }
    })
  }

  /** 只动 flowId 对得上的那一条(别的登录已经顶掉它时这一格不改)。 */
  #patchFlow(providerId: string, flowId: string, patch: Partial<AuthFlowState>): void {
    const flow = this.live.getState().flows[providerId]
    if (!flow || flow.flowId !== flowId) return
    this.#setFlow(providerId, { ...flow, ...patch })
  }

  #finishFlow(providerId: string, flowId: string, spaceId: string | undefined): void {
    const flow = this.live.getState().flows[providerId]
    if (flow?.flowId === flowId) this.#setFlow(providerId, undefined)
    if (spaceId) void this.credentials.get(spaceId).refetch()
    else this.credentials.invalidate()
  }

  #onFlowSignal(payload: unknown): void {
    const signal = flowSignalOf(payload)
    if (!signal) return
    const flow = this.live.getState().flows[signal.providerId]
    if (!flow || flow.flowId !== signal.flowId) {
      if (signal.phase === 'completed') this.credentials.invalidate(signal.spaceId)
      return
    }
    if (signal.phase === 'completed') this.#finishFlow(signal.providerId, signal.flowId, signal.spaceId)
    else if (signal.phase === 'cancelled') this.#setFlow(signal.providerId, undefined)
    else if (signal.phase === 'failed') this.#patchFlow(signal.providerId, signal.flowId, { ended: 'failed', busy: false, ...(signal.error ? { error: signal.error } : {}) })
    else if (signal.phase === 'expired') this.#patchFlow(signal.providerId, signal.flowId, { ended: 'expired', busy: false })
  }

  /**
   * 档位改完重读目录,直到列出来的型号真的变了(或试满几次):后端换那一家的实例是异步的,`settings.patch` 答回来、
   * `settings.changed` 推到的那一刻列出来的常常还是旧那一份。
   */
  async #refetchCatalogUntilChanged(spaceId: string): Promise<void> {
    const query = this.catalog.get(spaceId)
    const before = JSON.stringify(query.get().data?.models.map((model) => `${model.providerId}/${model.id}`) ?? [])
    for (let attempt = 0; attempt < TIER_SETTLE_TRIES; attempt++) {
      await query.refetch()
      const now = JSON.stringify(query.get().data?.models.map((model) => `${model.providerId}/${model.id}`) ?? [])
      if (now !== before) return
      await new Promise((resolve) => setTimeout(resolve, this.#deps.settleRetryMs))
    }
  }
}
