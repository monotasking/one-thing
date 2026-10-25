import { createStore, type StoreApi } from 'zustand/vanilla'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { credentialsContract, type CredentialBalance, type CredentialCard, type CredentialsContract } from '@onething/contract/credentials'
import { modelsContract, type ModelCard, type ModelsContract, type ProviderCard } from '@onething/contract/models'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { IDLE_AUTH_FLOW, type AuthFlowState } from '../../providers/auth'
import { hasDesktopHost, openExternal } from '../../platform/open-external'
import { createMutation, createQueryFamily, messageOf } from '../kernel'
import type { Mutation, QueryFamily } from '../kernel'
import type {
  ProviderSettingsBackend,
  ProviderSettingsLive,
  ServiceBalance,
  ServiceCatalog,
  ServiceCredential,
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
 *  · 目录 `models.list({ spaceId })` → 接法(服务商卡:名字、归哪一家、查不查得了余额、设置在哪一节)与型号;
 *    哪一种接法是订阅登录看 `credentials.oauthProviders`(登记了登录流程的那几家),一并在这一发里问;
 *  · 凭证 `credentials.list({ spaceId })` → 钥匙与账号(扩展存的密文不在这一页,丢掉);锁着时后端答空;
 *  · 档位 `settings.get({ id: 那一节, spaceId })` → 那一节 JSON Schema 里**带标题的枚举键**(「钥匙是在哪开的」),
 *    选项的人话名在 `options` 里(后端各家扩展自己写的);不带标题的键不画。
 *
 * ── 写(三只 mutation 记忙态,登录流与查余额的结果记在 `live`)──────────────
 *  · 钥匙池:加 / 删 / 停用(`credentials.add / remove / setDisabled`);加与删记在这一家那一格(钥匙池那条输入条
 *    等它的下降沿),停用记在那一行那一格。失败的原话进 `live.poolErrors`,**在忙态落下之前**写进去 —— 钥匙池的
 *    输入条按「忙态落下时有没有错」决定收不收;
 *  · 查余额 `credentials.balance`:点一次查一次,结果(或失败原因码)记在那一行;
 *  · 订阅登录 `credentials.login` → 把授权页交给系统浏览器 → 信号 `credentials.login` 收尾;浏览器跳不回来时把地址栏
 *    里的地址经 `loginComplete` 交回;取消 `loginCancel`;只退出登录 `logout`(账号那一行留着标「要重新登录」);
 *  · 思考档 `models.setThinking`(按工作区、按型号);档位 `settings.patch`;
 *  · 「新会话用它」写的是本机那一格(`model-defaults-next.ts`),与模型抽屉里点一行同一处。
 *
 * ── 推送 ─────────────────────────────────────────────────────────────────
 *  · `settings.changed`:那个工作区的目录标脏(思考档、档位改了列出来的就不同),是档位那一节就把那一格也标脏;
 *  · `credentials.locked / unlocked / loginRequired`:那个工作区的凭证标脏;`credentials.login`:登录流换相位;
 *  · 流断过又接上:全部标脏。
 * 新后端加删钥匙不发信号(契约里没有),所以自己写完自己重读那一格。
 */

export interface NextProviderSettingsDeps {
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly credentials: () => Promise<ContractClient<CredentialsContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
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

/** 服务商卡 → 接法。订阅那一类是登记了登录流程的那几家。 */
export function serviceProviderOf(card: ProviderCard, oauth: ReadonlySet<string>): ServiceProvider {
  return {
    id: card.id,
    name: card.name || card.id,
    family: card.family || card.id,
    kind: oauth.has(card.id) ? 'subscription' : 'apiKey',
    balance: card.balance,
    settings: card.settings,
  }
}

export function serviceModelOf(card: ModelCard): ServiceModel {
  return {
    providerId: card.providerId,
    id: card.id,
    contextWindow: card.contextWindow > 0 ? card.contextWindow : null,
    maxOutput: card.maxOutputTokens > 0 ? card.maxOutputTokens : null,
    price: { input: card.pricePerMillionTokens.input, output: card.pricePerMillionTokens.output },
    thinking: {
      levels: card.thinking.levels.filter((level): level is ServiceThinkingLevel => levelOf(level) !== null),
      fallback: levelOf(card.thinking.default) ?? 'off',
      configured: levelOf(card.thinking.configured),
    },
  }
}

export function serviceCatalogOf(list: { providers: readonly ProviderCard[]; models: readonly ModelCard[] }, oauth: ReadonlySet<string>): ServiceCatalog {
  return { providers: list.providers.map((card) => serviceProviderOf(card, oauth)), models: list.models.map(serviceModelOf) }
}

/** 凭证卡 → 钥匙 / 账号。扩展存的密文(`secret`)不在这一页。 */
export function serviceCredentialsOf(cards: readonly CredentialCard[]): ServiceCredential[] {
  const out: ServiceCredential[] = []
  for (const card of cards) {
    if (card.kind === 'apiKey') {
      out.push({ kind: 'apiKey', id: card.id, providerId: card.providerId, label: card.label, last4: card.last4, disabled: card.disabled })
    } else if (card.kind === 'oauth') {
      out.push({ kind: 'subscription', id: card.id, providerId: card.providerId, account: card.account, needsLogin: card.needsLogin, disabled: card.disabled })
    }
  }
  return out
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
  #offs: Array<() => void> | undefined

  constructor(deps: NextProviderSettingsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.catalog = createQueryFamily<ServiceCatalog>('providers.next.catalog', async (ctx) => {
      const [list, oauth] = await Promise.all([
        (await deps.models()).queries.list({ spaceId: ctx.key }),
        (await deps.credentials()).queries.oauthProviders({}),
      ])
      return serviceCatalogOf(list, new Set(oauth))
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
      key: (input) => (input.kind === 'add' || (input.kind === 'remove' && input.pool) ? this.poolKey(input.providerId) : this.rowKey(input.credentialId)),
      run: async (input) => {
        this.#setPoolError(input.providerId, undefined)
        try {
          const api = await deps.credentials()
          if (input.kind === 'add') return await api.commands.add({ providerId: input.providerId, secret: input.secret, ...(input.label.trim() ? { label: input.label.trim() } : {}), spaceId: input.spaceId })
          if (input.kind === 'remove') return await api.commands.remove({ id: input.credentialId, spaceId: input.spaceId })
          if (input.kind === 'disable') return await api.commands.setDisabled({ id: input.credentialId, disabled: input.disabled, spaceId: input.spaceId })
          return await api.commands.logout({ id: input.credentialId, spaceId: input.spaceId })
        } catch (error) {
          // 原话**在忙态落下之前**记上:钥匙池的输入条按「落下那一刻有没有错」决定收不收。
          this.#setPoolError(input.providerId, messageOf(error))
          throw error
        }
      },
      optimistic: (input) => {
        if (input.kind !== 'disable') return
        return this.credentials.get(input.spaceId).patch((prev) => prev?.map((one) => (one.id === input.credentialId ? { ...one, disabled: input.disabled } : one)))
      },
      settle: (_result, input) => {
        void this.credentials.get(input.spaceId).refetch()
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
      stream.onSignal('credentials.locked', credentialsOf),
      stream.onSignal('credentials.unlocked', credentialsOf),
      stream.onSignal('credentials.loginRequired', credentialsOf),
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
    this.live.setState(EMPTY_LIVE, true)
  }

  /* ── 内部 ──────────────────────────────────────────────────────────── */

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
