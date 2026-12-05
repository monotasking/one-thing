import { useEffect, useMemo } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { agentContract, type AgentContract } from '@onething/contract/agent'
import { extensionsContract, type ExtensionsContract } from '@onething/contract/extensions'
import { sessionContract, type EnvironmentSources, type SessionBudget, type SessionContract } from '@onething/contract/session'
import type { BudgetSegment } from '@onething/contract/session-records'
import type { Inline } from '@onething/contract/shapes'
import type { SessionEnvironment } from '@onething/contract/stages'
import { useT, type TFn } from '../../i18n'
import { backendHas } from '../../platform/backend-capabilities'
import { extensionDisplayName } from '../extension-name'
import { createQueryFamily, useQuery, type QueryFamily } from '../kernel'
import type { ContextRow, ContextRules, ContextToolGroup, RequestPreviewRead, SessionContextBackend, SessionContextRead, SessionContextSlot, SessionContextView } from '../session-context'
import type { ToolCatalog } from '../tool-catalog'
import { nextEnvironments, type NextEnvironments, type NextStreamFeed } from './environment-next'
import { contextUsedOfBudget } from './meter-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'
import { nextToolCatalog, type NextToolCatalog } from './tool-catalog-next'

/**
 * **新后端那一套「这一轮给 AI 带了什么」**(10-26;接缝 `../session-context.ts`,由 `data/backends.ts` 挑)。
 *
 * ── 取数:一格自己的,三格借别人的 ───────────────────────────────────────────
 *  · 自己的(一族 query,键 = 会话 id):`session.environmentSources`(拼好的 system 各段原文与来源、每轮块的 key 与来源)、
 *    `session.budget`(上一次请求每段估多少 token、工具带来源)、`extensions.list`(来源 `ext:<id>` 的名字、它清单里声明的
 *    每段 / 每块叫什么)、`agent.forSession`(对话规则用的是哪一份;这台后端没挂 `agent` 就不问)。四发并行,只有第一发
 *    答不上算失败,其余答不上就缺那一格;
 *  · 借的:每轮块的原文在会话环境里(`environment-next.ts` 全进程那一只,模型药丸、权限药丸读同一份);工具的说明与在不在
 *    工具面上在工具目录里(`tool-catalog-next.ts` 全进程那一只,`@` 抽屉读同一份)。
 *
 * ── 推送标脏(有人在看就后台补拉、不清屏)───────────────────────────────────
 * `session.environment-changed`(说明或现况变了)、账本 `run/end`(一轮收场,预算换成新的那一次)、流断过又接上(整族)。
 * 借的那两格各自的推送由它们自己认。
 *
 * ── 算(纯函数 `sessionContextViewOf`)──────────────────────────────────────
 *  · system 各段:原文与来源照 `environmentSources`;名字 = 来源那只扩展声明的名字,核心的工具用法段叫「工具用法」,都没有就是段 id;
 *    token 按预算里同名那一段;
 *  · 每轮块:原文在环境里;一块估多少 = 它在提醒里那一行的字数 × 上一次请求最后那份现况的「token / 字」;整节一共多少
 *    = 预算里全部现况(历史里每一轮都带着当时那一份,所以它随对话变长);
 *  · 工具:工具面上的每一只(目录还没到就用预算里那几只),按来源分组,核心的组在前;token 按预算里同名那一只;
 *  · 对话历史:预算按角色的几段 + 图片与文件一行;
 *  · 还没发过请求(预算是空的):各块照列,没有数。
 */

type ExtensionRow = Awaited<ReturnType<ContractClient<ExtensionsContract>['queries']['list']>>[number]

export interface NextContextFacts {
  readonly sources: EnvironmentSources
  readonly budget: SessionBudget | null
  readonly extensions: readonly ExtensionRow[]
  readonly rules: ContextRules | null
}

export interface NextSessionContextDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly extensions: () => Promise<ContractClient<ExtensionsContract>>
  /** 这台后端没挂 `agent` 契约时答 null(不问)。 */
  readonly agent: () => Promise<ContractClient<AgentContract>> | null
  readonly stream: () => NextStreamFeed
  readonly environments: () => NextEnvironments
  readonly toolCatalog: () => NextToolCatalog
}

const DEFAULT_DEPS: NextSessionContextDeps = {
  session: () => nextApi(sessionContract),
  extensions: () => nextApi(extensionsContract),
  agent: () => (backendHas(agentContract.id) ? nextApi(agentContract) : null),
  stream: nextStream,
  environments: nextEnvironments,
  toolCatalog: nextToolCatalog,
}

const CORE = 'core'
const TOOL_USAGE_SEGMENT = 'tools'

function inlineText(text: Inline): string {
  return typeof text === 'string' ? text : `[${text.ref.hash}]`
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

/** 事实 → 抽屉里的五块(纯函数,判据见文件头「算」)。 */
export function sessionContextViewOf(
  facts: NextContextFacts,
  environment: SessionEnvironment | undefined,
  catalog: ToolCatalog | undefined,
  t: TFn,
): SessionContextView {
  const budget = facts.budget
  const segments: readonly BudgetSegment[] = budget?.budget.segments ?? []
  const inGroup = (group: BudgetSegment['group']) => segments.filter((segment) => segment.group === group)
  const tokensOf = (group: BudgetSegment['group'], name: string): number | null => {
    const found = inGroup(group).filter((segment) => segment.name === name)
    return found.length > 0 ? sum(found.map((segment) => segment.tokens)) : null
  }
  const groupTokens = (...groups: BudgetSegment['group'][]): number | null => (budget ? sum(groups.flatMap(inGroup).map((segment) => segment.tokens)) : null)
  const byId = new Map(facts.extensions.map((row) => [`ext:${row.id}`, row]))
  const sourceName = (by: string): string => (by === CORE ? t('sessionContext.builtin') : extensionDisplayName(t, { id: by.replace(/^ext:/, ''), name: byId.get(by)?.name }))

  const system: ContextRow[] = facts.sources.system.map((segment) => ({
    id: `system:${segment.id}`,
    name: segment.by === CORE && segment.id === TOOL_USAGE_SEGMENT ? t('sessionContext.toolUsage') : byId.get(segment.by)?.environment?.system?.[segment.id] ?? segment.id,
    source: sourceName(segment.by),
    tokens: tokensOf('system', segment.id),
    text: segment.text,
  }))

  const reminders = inGroup('environment')
  const last = reminders.at(-1)
  const perChar = last && last.chars > 0 ? last.tokens / last.chars : null
  const turn: ContextRow[] = facts.sources.turn.map(({ key, by }) => {
    const block = environment?.promptTurn.find((one) => one.key === key)
    const text = block ? inlineText(block.text) : ''
    return {
      id: `turn:${key}`,
      name: byId.get(by)?.environment?.turn?.[key] ?? key,
      source: sourceName(by),
      tokens: perChar === null ? null : Math.max(1, Math.ceil(`${key}: ${text}`.length * perChar)),
      text,
    }
  })

  const surface = catalog
    ? catalog.items.filter((item) => item.kind === 'tool' && item.onSurface).map((item) => ({ name: item.name, description: item.description, origin: item.origin }))
    : inGroup('tools').map((segment) => ({ name: segment.name, description: '', origin: segment.origin ?? CORE }))
  const origins = [...new Set(surface.map((tool) => tool.origin))].sort((a, b) => (a === CORE ? -1 : b === CORE ? 1 : sourceName(a).localeCompare(sourceName(b))))
  const tools: ContextToolGroup[] = origins.map((origin) => {
    const members = surface.filter((tool) => tool.origin === origin).map((tool) => ({ name: tool.name, description: tool.description, tokens: tokensOf('tools', tool.name) }))
    return {
      id: origin,
      source: sourceName(origin),
      tokens: budget ? sum(members.map((tool) => tool.tokens ?? 0)) : null,
      tools: members,
    }
  })

  const roleName: Readonly<Record<string, string>> = { user: t('sessionContext.historyUser'), assistant: t('sessionContext.historyAssistant') }
  const attachments = inGroup('attachments')
  const history: ContextRow[] = [
    ...inGroup('history').map((segment) => ({ id: `history:${segment.name}`, name: roleName[segment.name] ?? segment.name, source: null, tokens: segment.tokens, text: null })),
    ...(attachments.length > 0 ? [{ id: 'history:attachments', name: t('sessionContext.attachments'), source: null, tokens: sum(attachments.map((segment) => segment.tokens)), text: null }] : []),
  ]

  return {
    measured: budget !== null,
    usedTokens: contextUsedOfBudget(budget),
    estimatedTokens: budget ? budget.budget.totalTokens : null,
    rules: facts.rules,
    system,
    systemTokens: groupTokens('system'),
    turn,
    turnTokens: groupTokens('environment'),
    tools,
    toolsTokens: groupTokens('tools'),
    history,
    historyTokens: groupTokens('history', 'attachments'),
  }
}

export class NextSessionContext implements SessionContextBackend {
  readonly facts: QueryFamily<NextContextFacts>
  readonly previews: QueryFamily<string>
  readonly context: SessionContextSlot
  readonly deps: NextSessionContextDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextSessionContextDeps = DEFAULT_DEPS) {
    this.deps = deps
    this.facts = createQueryFamily<NextContextFacts>('next.sessionContext', async (ctx) => {
      const sessionId = ctx.key
      const session = await deps.session()
      const agent = deps.agent()
      const [sources, budget, extensions, rules] = await Promise.all([
        session.queries.environmentSources({ sessionId }),
        session.queries.budget({ sessionId }).catch(() => null),
        deps.extensions().then((api) => api.queries.list({})).catch(() => []),
        agent ? agent.then((api) => api.queries.forSession({ sessionId })).then((answer) => ({ name: answer.name, builtin: answer.builtin })).catch(() => null) : Promise.resolve(null),
      ])
      return { sources, budget, extensions, rules }
    })
    this.previews = createQueryFamily<string>('next.requestPreview', async (ctx) => {
      const session = await deps.session()
      return (await session.queries.requestPreview({ sessionId: ctx.key })).text
    })
    this.context = {
      useContext: (sessionId, active) => useNextSessionContext(this, sessionId, active),
      useRequestPreview: (sessionId, active) => useNextRequestPreview(this, sessionId, active),
    }
  }

  /** 订上推送(幂等:订过就不再订)。 */
  listen(): void {
    if (this.#offs) return
    const stream = this.deps.stream()
    const known = (sessionId: string) => this.facts.keys().includes(sessionId)
    const previewed = (sessionId: string) => this.previews.keys().includes(sessionId)
    this.#offs = [
      stream.onSignal('session.environment-changed', (payload) => {
        const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId
        if (typeof sessionId !== 'string') return
        if (known(sessionId)) this.facts.invalidate(sessionId)
        if (previewed(sessionId)) this.previews.invalidate(sessionId)
      }),
      stream.onRecord((sessionId, record) => {
        if (record.type === 'run/end' && known(sessionId)) this.facts.invalidate(sessionId)
        if ((record.type === 'run/end' || record.type === 'tools/loaded') && previewed(sessionId)) this.previews.invalidate(sessionId)
      }),
      stream.onReady(({ first }) => {
        if (first) return
        this.facts.invalidate()
        this.previews.invalidate()
      }),
    ]
  }

  /** 退订、整族归零(热更与测试用)。 */
  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.facts.reset()
    this.previews.reset()
  }
}

/** 组件侧的读法(hook 写在对象外,由 `context.useContext` 转进来;判据见文件头「取数」)。 */
function useNextSessionContext(backend: NextSessionContext, sessionId: string, active: boolean): SessionContextRead {
  const t = useT()
  const environments = backend.deps.environments()
  const catalogs = backend.deps.toolCatalog()
  const facts = backend.facts.get(sessionId)
  const environment = environments.query.get(sessionId)
  const catalog = catalogs.query.get(sessionId)
  useEffect(() => {
    if (!sessionId || !active) return
    backend.listen()
    environments.listen(backend.deps.stream())
    catalogs.listen()
    void facts.ensure()
    void environment.ensure()
    void catalog.ensure()
  }, [backend, sessionId, active, environments, catalogs, facts, environment, catalog])
  const factsSnapshot = useQuery(facts)
  const environmentData = useQuery(environment).data
  const catalogData = useQuery(catalog).data
  const view = useMemo(
    () => (factsSnapshot.data ? sessionContextViewOf(factsSnapshot.data, environmentData, catalogData, t) : undefined),
    [factsSnapshot.data, environmentData, catalogData, t],
  )
  return {
    phase: factsSnapshot.data ? 'ready' : factsSnapshot.error ? 'error' : 'initial',
    view,
    error: factsSnapshot.data ? undefined : factsSnapshot.error,
  }
}

function useNextRequestPreview(backend: NextSessionContext, sessionId: string, active: boolean): RequestPreviewRead {
  const preview = backend.previews.get(sessionId)
  useEffect(() => {
    if (!sessionId || !active) return
    backend.listen()
    void preview.ensure()
  }, [backend, sessionId, active, preview])
  const snapshot = useQuery(preview)
  return {
    phase: snapshot.data !== undefined ? 'ready' : snapshot.error ? 'error' : 'initial',
    text: snapshot.data,
    error: snapshot.data !== undefined ? undefined : snapshot.error,
  }
}
