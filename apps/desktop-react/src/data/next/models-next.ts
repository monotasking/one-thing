import { useEffect, useMemo } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { modelsContract, type ModelCard, type ModelsContract, type ProviderCard } from '@onething/contract/models'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import type { SessionEnvironment, ThinkingLevel } from '@onething/contract/stages'
import type { ThinkingRung } from '../../providers/store'
import { familyNameOf, familyOrderOf } from '../../providers/model-services'
import { findSession } from '../../expose/projection'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { currentSpaceId, useCurrentSpaceId } from '../../workspace/current'
import { createMutation, createQueryFamily, useAsyncPending, useQuery } from '../kernel'
import type { Mutation, QueryFamily } from '../kernel'
import type { ModelsBackend, ModelsReads, SessionModelFact } from '../models-backend'
import { EMPTY_PREFS } from '../models-view'
import type { CatalogModel, ModelSelection, ProviderModelPrefs, ProviderOption, ProviderPrefs } from '../models-view'
import { useSessionsSource } from '../sessions-source'
import { NextEnvironments, nextEnvironments, type NextStreamFeed } from './environment-next'
import { useNewSessionModel, useNewSessionModels, type NewSessionModel } from './model-defaults-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'

/**
 * **新后端那一套模型实现**(S4-b 笔 8;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 8)。
 * 接缝是 `../models-backend.ts` 的 `ModelsBackend`,由 `data/backends.ts` 挑。
 *
 * ── 取数 ─────────────────────────────────────────────────────────────────
 *  · **一个空间一份 `models.list`**(一族 query,键 = 空间 id):服务商、模型卡、每张卡上这个空间给它配的思考档
 *    (`thinking.configured`)一发全到,`modelsFactsOf` 换成屏幕认的三样 —— 名册(`ProviderOption`)、窄投影
 *    (`ProviderPrefs`:每家列它全部的模型、逐模型的思考档)、目录(`CatalogModel`:窗口、单价、思考阶梯)。
 *    新后端没有「开关」「勾过哪些型」「空间默认那一家」这几件设置:登记着的就是能选的,默认那一对是后端的缺省、
 *    只有会话的环境里看得到;
 *  · **会话那一格读 `session.environment`**(`environment-next.ts`):环境里的模型就是这条会话下一轮会用的那一对,
 *    会话没指定时它是后端的缺省 —— 药丸写得出名字;环境还没到时先用会话卡片上记着的那一对;
 *  · 会话所在的空间也从环境来(卡片上的 `spaceId` 垫底,草稿态是当前空间):抽屉列的、读数查的,都是这条会话
 *    那个空间的目录。
 *
 * 读法挂上就确保问过(下面 `nextModelsReads` 里的 effect)—— 新后端的目录是后端内存里的一次读,不碰网,
 * 所以不必像旧那一侧那样把名册与目录压到抽屉打开时才拉。
 *
 * ── 写 ───────────────────────────────────────────────────────────────────
 *  · 换会话的模型:`session.setModel`;对账 = 把这条会话的环境再问一次(撤牌之前要等的那一口);
 *  · 思考档:`models.setThinking`,写的是**会话所在那个空间**的表(按模型记,U50:这个空间里用这一型的会话
 *    从下一轮起都用这一档)。乐观补丁打在那个空间那一格上,成了换成后端答的那张卡,败了回滚 + 通知后端原话;
 *  · 选中即默认:新后端没有「空间默认模型」这件设置(缺省那一对是后端起的时候定的),这一口什么都不做。
 *
 * ── 推送 ─────────────────────────────────────────────────────────────────
 *  · `settings.changed`:那个空间(或全局节变了时整族)的目录标脏 —— 思考档表、自配端点这类改了,列出来的就不同;
 *  · 环境那一格的三种(见 `environment-next.ts`);
 *  · 流断过又接上:整族标脏。
 */

export interface NextModelsDeps {
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => NextStreamFeed
  /** 会话环境那一族用哪一只。缺省全进程那一只(权限药丸读的是同一份);不给就自己造一只(测试)。 */
  readonly environments?: () => NextEnvironments
}

const DEFAULT_DEPS: NextModelsDeps = {
  models: () => nextApi(modelsContract),
  session: () => nextApi(sessionContract),
  stream: nextStream,
  environments: nextEnvironments,
}

/** 一个空间的目录事实,已经换成屏幕的形状。 */
export interface NextModelsFacts {
  readonly providers: readonly ProviderOption[]
  readonly prefs: ProviderPrefs
  readonly catalog: Readonly<Record<string, CatalogModel[]>>
}

/* ── 纯判据:新词汇 → 屏幕形状 ───────────────────────────────────────────── */

type ThinkingReadings = Pick<
  CatalogModel,
  'thinkingLevels' | 'thinkingToggleable' | 'thinkingDefaultOn' | 'thinkingDefaultLevel'
>

/**
 * 模型卡的思考分层 → 目录行的思考四格(`thinkingStateOf` 吃的那一份)。
 * 新契约把「关」也写成一档(`off`):声明了它 = 能关;除它以外的档是阶梯;一档都没有 = 这一型不思考
 * (`thinkingLevels: null`,药丸不写档、右栏不画阶梯)。缺省档是 `off` = 什么都不设时不思考。
 */
export function thinkingReadingsOf(thinking: ModelCard['thinking']): ThinkingReadings {
  const levels = thinking.levels.filter((level): level is Exclude<ThinkingLevel, 'off'> => level !== 'off')
  if (levels.length === 0) {
    return { thinkingLevels: null, thinkingToggleable: false, thinkingDefaultOn: false, thinkingDefaultLevel: null }
  }
  return {
    thinkingLevels: levels,
    thinkingToggleable: thinking.levels.includes('off'),
    thinkingDefaultOn: thinking.default !== 'off',
    thinkingDefaultLevel: thinking.default === 'off' ? null : thinking.default,
  }
}

/** 一张模型卡 → 目录里的一行。窗口不是正数读作不知道;单价照卡上写的(自配端点缺省记 0,那就是 0)。 */
export function catalogModelOf(card: ModelCard): CatalogModel {
  return {
    id: card.id,
    contextLength: card.contextWindow > 0 ? card.contextWindow : null,
    pricing: { input: card.pricePerMillionTokens.input, output: card.pricePerMillionTokens.output },
    ...thinkingReadingsOf(card.thinking),
  }
}

/**
 * 这个空间给这一型配的档 → 窄投影里逐模型的那两张表(`thinkingStateOf` 照抄发送链的读法:`thinking[m]`
 * 是开没开、`thinkingEffort[m]` 是哪一档)。`null` = 没配,两张表里都没有这一行 —— 屏幕写模型自带的缺省档。
 */
export function withThinkingConfigured(
  config: ProviderModelPrefs,
  modelId: string,
  configured: ThinkingLevel | null,
): ProviderModelPrefs {
  const thinking = { ...config.thinking }
  const thinkingEffort = { ...config.thinkingEffort }
  delete thinking[modelId]
  delete thinkingEffort[modelId]
  if (configured === 'off') thinking[modelId] = false
  else if (configured !== null) {
    thinking[modelId] = true
    thinkingEffort[modelId] = configured
  }
  return { ...config, thinking, thinkingEffort }
}

/**
 * 名册 → 抽屉认的那张表(S4-c)。名册按**家**排(`familyOrderOf`:同一个 `family` 的几家挨着,哪几家是一家由服务商卡
 * 自己说,后端各家扩展清单里声明;这里一个服务商的名字都不点)。组头写**家**的名字;一家有几种接法时它们共一个组头(`section` = 家),主业以外那几位的行上
 * 挂一枚小标签写它自己的名字(「ChatGPT 订阅」)—— 同一型两条路都能走时,行上说得出这一行走的是哪一条(旧后端
 * 那边是两个组头「OpenAI」「Codex」,用户看得出走订阅还是走钥匙;并成一家之后这件事由标签说)。
 */
export function providerOptionsOf(providers: readonly ProviderCard[]): ProviderOption[] {
  return familyOrderOf(providers).flatMap((members) => {
    const name = familyNameOf(members)
    const shared = members.length > 1
    return members.map((member, index) => ({
      id: member.id,
      name: name || member.id,
      ...(shared ? { section: member.family } : {}),
      ...(shared && index > 0 ? { tag: member.name || member.id } : {}),
    }))
  })
}

/**
 * 这个工作区记着的「新会话用哪一型」→ 窄投影里「默认那一家」那两格(`defaultSelectionOf` 读的就是它们):草稿态的
 * 药丸写它、选中态落在它上面。记着的那一型不在这个工作区的目录里(扩展关了、端点删了)就当没记,原样交回。
 */
export function withNewSessionDefault(prefs: ProviderPrefs, remembered: NewSessionModel | undefined): ProviderPrefs {
  if (!remembered) return prefs
  const config = prefs.configs[remembered.providerId]
  if (!config || !config.selectedModels.includes(remembered.modelId)) return prefs
  return {
    defaultProvider: remembered.providerId,
    configs: { ...prefs.configs, [remembered.providerId]: { ...config, model: remembered.modelId } },
  }
}

/**
 * `models.list` 的答案 → 屏幕的三样。名册按家排(`providerOptionsOf`),模型照后端交的次序;组头写家的名字。
 * 每家列它登记着的全部模型(新后端没有「勾过哪些」);开关恒开(新后端没有开关);「默认那一家」由读的那一刻
 * 按这个工作区记着的那一型补上(`withNewSessionDefault`),不进这一格。
 */
export function modelsFactsOf(list: { providers: readonly ProviderCard[]; models: readonly ModelCard[] }): NextModelsFacts {
  const providers: ProviderOption[] = providerOptionsOf(list.providers)
  const catalog: Record<string, CatalogModel[]> = {}
  const configs: Record<string, ProviderModelPrefs> = {}
  for (const provider of list.providers) {
    catalog[provider.id] = []
    configs[provider.id] = { enabled: true, selectedModels: [], model: '', thinking: {}, thinkingEffort: {} }
  }
  for (const card of list.models) {
    const config = configs[card.providerId]
    if (!config) continue
    catalog[card.providerId].push(catalogModelOf(card))
    configs[card.providerId] = withThinkingConfigured(
      { ...config, selectedModels: [...config.selectedModels, card.id] },
      card.id,
      card.thinking.configured,
    )
  }
  return { providers, prefs: { defaultProvider: '', configs }, catalog }
}

/** 这个空间这一型的思考档换了:只动窄投影里那一行,目录不变。这一家不在表里 = 原样交回。 */
export function withModelThinking(
  facts: NextModelsFacts,
  providerId: string,
  modelId: string,
  configured: ThinkingLevel | null,
): NextModelsFacts {
  const config = facts.prefs.configs[providerId]
  if (!config) return facts
  return {
    ...facts,
    prefs: { ...facts.prefs, configs: { ...facts.prefs.configs, [providerId]: withThinkingConfigured(config, modelId, configured) } },
  }
}

/** 阶梯上的一根 → 新契约的一档。新契约只有这四档;别的(旧那一侧才有的 minimal / xhigh / max / 只开不分档)写不进去。 */
const LEVEL_OF_RUNG: Readonly<Partial<Record<ThinkingRung, ThinkingLevel>>> = {
  off: 'off',
  low: 'low',
  medium: 'medium',
  high: 'high',
}

/** 思考档那只 mutation 的格:同一个空间、同一家、同一型 = 同一格(阶梯上的忙态读它)。 */
export function thinkingKey(spaceId: string, providerId: string, modelId: string): string {
  return `${spaceId}\u0000${providerId}\u0000${modelId}`
}

interface ThinkingWrite {
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
  readonly level: ThinkingLevel
}

/** 恒等的空表 —— 缺席时交同一个引用,照它 memo 的下游不白重渲(律④)。 */
const NO_PROVIDERS: readonly ProviderOption[] = []
const EMPTY_CATALOG: Readonly<Record<string, CatalogModel[]>> = {}

/* ── 实现 ──────────────────────────────────────────────────────────────── */

export class NextModelsBackend implements ModelsBackend {
  readonly #deps: NextModelsDeps
  /** 一个空间一格目录事实。 */
  readonly lists: QueryFamily<NextModelsFacts>
  /** 一条会话一格环境。 */
  readonly environments: NextEnvironments
  readonly thinkingMutation: Mutation<ThinkingWrite, ModelCard>
  readonly reads: ModelsReads
  /** 订着的推送的退订;没启动过 = undefined。 */
  #offs: Array<() => void> | undefined

  constructor(deps: NextModelsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.lists = createQueryFamily<NextModelsFacts>('models.next.list', async (ctx) =>
      modelsFactsOf(await (await deps.models()).queries.list({ spaceId: ctx.key })),
    )
    this.environments = deps.environments?.() ?? new NextEnvironments(deps.session)
    this.thinkingMutation = createMutation<ThinkingWrite, ModelCard>('models.next.thinking', {
      key: (input) => thinkingKey(input.spaceId, input.providerId, input.modelId),
      optimistic: (input) =>
        this.lists.get(input.spaceId).patch((prev) => prev && withModelThinking(prev, input.providerId, input.modelId, input.level)),
      run: async (input) =>
        (await deps.models()).commands.setThinking({
          providerId: input.providerId,
          modelId: input.modelId,
          level: input.level,
          spaceId: input.spaceId,
        }),
      // 换成后端答的那张卡上的档(它说了算:比如它把这一档折回了缺省)。
      settle: (card, input) => {
        this.lists.get(input.spaceId).patch((prev) => prev && withModelThinking(prev, card.providerId, card.id, card.thinking.configured))
      },
      onError: (error) => {
        notify({
          level: 'warn',
          source: 'model.thinking',
          title: t('model.thinkingFailed'),
          body: error.message,
          detail: error.message,
        })
      },
    })
    this.reads = nextModelsReads(this)
  }

  async start(): Promise<void> {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.environments.listen(stream)
    const invalidateSpaceOf = (payload: unknown): void => {
      const spaceId = (payload as { spaceId?: unknown } | null)?.spaceId
      if (typeof spaceId === 'string') this.lists.invalidate(spaceId)
      else this.lists.invalidate()
    }
    this.#offs = [
      stream.onSignal('settings.changed', invalidateSpaceOf),
      // 一家服务商的模型列表从厂商那边拉回来了(或拉不到、换回资料表):那个工作区的模型抽屉重读。
      stream.onSignal('model-list.changed', invalidateSpaceOf),
      stream.onReady(({ first }) => {
        if (!first) this.lists.invalidate()
      }),
    ]
    await this.lists.get(currentSpaceId()).ensure()
  }

  async refresh(): Promise<void> {
    await this.lists.get(currentSpaceId()).refetch()
  }

  async ensureCatalog(): Promise<void> {
    await this.lists.get(currentSpaceId()).ensure()
  }

  async ensureVisibleCatalogs(current: ModelSelection | null): Promise<void> {
    await this.lists.get(current?.spaceId ?? currentSpaceId()).ensure()
  }

  async setSessionModel(sessionId: string, provider: string, model: string): Promise<void> {
    await (await this.#deps.session()).commands.setModel({ sessionId, providerId: provider, modelId: model })
  }

  async confirmSessionModel(sessionId: string): Promise<void> {
    await this.environments.query.get(sessionId).refetch()
  }

  async rememberDefault(provider: string, model: string): Promise<void> {
    // 新后端没有「空间默认模型」这件设置:记在本机、按工作区分(`model-defaults-next.ts`),建会话时经
    // `session.create` 带上(`session-list-next.ts`)。
    if (!provider || !model) return
    useNewSessionModels.getState().remember(currentSpaceId(), { providerId: provider, modelId: model })
  }

  async setThinking(selection: ModelSelection, rung: ThinkingRung): Promise<void> {
    const level = LEVEL_OF_RUNG[rung]
    // 阶梯只画模型卡上声明过的档,写不进去的那几根在新后端下根本不出现;真到了这里也不发一发注定被拒的请求。
    if (!level || !selection.provider || !selection.model) return
    await this.thinkingMutation.run({
      spaceId: selection.spaceId ?? currentSpaceId(),
      providerId: selection.provider,
      modelId: selection.model,
      level,
    })
  }

  reset(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.environments.reset()
    this.lists.reset()
    this.thinkingMutation.reset()
  }
}

/**
 * 组件侧的读法。hook 写在一只对象里而不是类的方法上(类里的 hook 过不了 `react-hooks/rules-of-hooks`);
 * 它们只读 `backend` 上那几族 query,挂上就确保问过。
 */
function nextModelsReads(backend: NextModelsBackend): ModelsReads {
  /** 这条会话的环境;空串 = 草稿态,没有。 */
  const useEnvironment = (sessionId: string): SessionEnvironment | undefined => {
    const data = useQuery(backend.environments.query.get(sessionId)).data
    useEffect(() => {
      if (sessionId) void backend.environments.query.get(sessionId).ensure()
    }, [sessionId])
    return sessionId ? data : undefined
  }

  /** 那个空间的目录事实;`spaceId` 缺席 = 当前空间。 */
  const useFacts = (spaceId: string | undefined): NextModelsFacts | undefined => {
    const current = useCurrentSpaceId()
    const space = spaceId ?? current
    const data = useQuery(backend.lists.get(space)).data
    useEffect(() => {
      void backend.lists.get(space).ensure()
    }, [space])
    return data
  }

  return {
    useSpaceOf: (sessionId) => {
      const environment = useEnvironment(sessionId)
      const cardSpace = useSessionsSource((st) => findSession(st.sessions, sessionId)?.workspaceId)
      const current = useCurrentSpaceId()
      return environment?.spaceId ?? cardSpace ?? current
    },
    useSessionModel: (sessionId) => {
      const environment = useEnvironment(sessionId)
      const card = useSessionsSource((st) => findSession(st.sessions, sessionId))
      return useMemo<SessionModelFact | undefined>(
        () => (environment ? { provider: environment.providerId, model: environment.modelId } : card),
        [environment, card],
      )
    },
    useProviderOptions: (spaceId) => useFacts(spaceId)?.providers ?? NO_PROVIDERS,
    useProviderPrefs: (spaceId) => {
      const current = useCurrentSpaceId()
      const prefs = useFacts(spaceId)?.prefs
      const remembered = useNewSessionModel(spaceId ?? current)
      return useMemo(() => (prefs ? withNewSessionDefault(prefs, remembered) : EMPTY_PREFS), [prefs, remembered])
    },
    // 新后端一个空间的目录一发全到:交整张(多出来的家不碍事,下游按 provider id 取),身份跟着那一格走。
    useCatalogRecord: (_providerIds, spaceId) => useFacts(spaceId)?.catalog ?? EMPTY_CATALOG,
    useThinkingSaving: (selection) => {
      const current = useCurrentSpaceId()
      return useAsyncPending(
        backend.thinkingMutation,
        selection ? thinkingKey(selection.spaceId ?? current, selection.provider, selection.model) : '',
      )
    },
  }
}
