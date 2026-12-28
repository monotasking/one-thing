import { frozenFlagOf } from '../ui/list-placement'
import type { OAuthStatusResponse } from '@shared/ipc/oauth'
import type { MessageKey, TFn } from '../i18n'
import type { ServiceBalance, ServiceCredential, ServiceFailure, ServiceLimit, ServiceProvider } from '../data/provider-settings'
import type { PoolRow, PoolView } from './projection'
import { failureFact, initialOf } from './projection'
import { quotaResetShort } from './quota'
import type { Fact, ModeTab, ProviderFamilyView, ProviderMode, RailRow, StatusTone } from './types'

/**
 * **「模型服务」新后端那一块面的判据**(S4-c,`components/ModelServicesPanel.tsx` 的事实层;纯函数,可断言)。
 *
 * 新后端的词汇(接法、钥匙、账号)在这里摆成旧页那几件认的形状 —— 名册行(`RailRow`)、家(`ProviderFamilyView`)、
 * 接法的分段器(`ModeTab`)、钥匙池(`PoolView`)、订阅登录卡的登录态(`OAuthStatusResponse`)。件一个都不改词汇,
 * 新旧两块面画出来是同一套形。
 *
 * **家是服务商自己说的**:每种接法带一格 `family`(后端各家扩展清单里声明),同一格的几种接法是一家 —— OpenAI 的
 * API 钥匙与 ChatGPT 订阅登录在左栏是一行「OpenAI」,点进去是两种接法。这里一个服务商的名字都不点。
 */

/** 一家:左栏一行。 */
export interface ServiceFamily {
  readonly id: string
  readonly name: string
  /** 至少一种接法;id 就是家名的那一位排第一(它是这家的主业)。 */
  readonly members: readonly ServiceProvider[]
}

/**
 * 按家分组:家按第一次出现的次序;一家里 id 就是家名的那一位排第一,其余照原来的次序。新后端的模型抽屉
 * (`data/next/models-next.ts`)与这一页读同一条判据。
 */
export function familyOrderOf<T extends { readonly id: string; readonly family: string }>(items: readonly T[]): T[][] {
  const families = new Map<string, T[]>()
  for (const item of items) {
    const members = families.get(item.family) ?? []
    members.push(item)
    families.set(item.family, members)
  }
  return [...families.entries()].map(([family, members]) => {
    const primary = members.findIndex((member) => member.id === family)
    return primary <= 0 ? members : [members[primary]!, ...members.filter((_, index) => index !== primary)]
  })
}

/** 一家的名字:id 就是家名的那一位的名字;那一位不在(只登记了订阅那一半)就用排第一的那位的。 */
export function familyNameOf(members: readonly { readonly id: string; readonly name: string; readonly family: string }[]): string {
  const primary = members.find((member) => member.id === member.family) ?? members[0]
  return primary?.name || primary?.id || ''
}

export function serviceFamiliesOf(providers: readonly ServiceProvider[]): ServiceFamily[] {
  return familyOrderOf(providers).map((members) => ({ id: members[0]!.family, name: familyNameOf(members), members }))
}

/** 这一种接法的钥匙 / 账号(池序)。 */
export function credentialsOfMember(member: ServiceProvider, credentials: readonly ServiceCredential[]): ServiceCredential[] {
  const kind = member.kind === 'subscription' ? 'subscription' : 'apiKey'
  return credentials.filter((one) => one.providerId === member.id && one.kind === kind)
}

/** 这一种接法此刻接没接上:有一把没停用的钥匙,或有一个登着、没停用的账号。 */
export function memberConnected(member: ServiceProvider, credentials: readonly ServiceCredential[]): boolean {
  return credentialsOfMember(member, credentials).some((one) => !one.disabled && (one.kind === 'apiKey' || !one.needsLogin))
}

/** 分段器那一格的名字:钥匙那一类说「API 密钥」,订阅那一类说它自己的名字(「ChatGPT 订阅」)。 */
export function memberLabelFact(member: ServiceProvider): Fact {
  return member.kind === 'subscription' ? { key: 'providers.factRaw', vars: { text: member.name } } : { key: 'providers.modeApi' }
}

/**
 * 这一种接法的现状读数(分段器那一格的第二段 / 名册副行)。`known` 假 = 凭证此刻读不到(锁着 / 还没问到),
 * 一律说「状态未知」,不说「未配置」。
 */
export function memberStateFact(member: ServiceProvider, credentials: readonly ServiceCredential[], known: boolean): Fact {
  if (!known) return { key: 'providers.factUnknown' }
  const mine = credentialsOfMember(member, credentials)
  if (member.kind === 'subscription') {
    if (mine.some((one) => one.kind === 'subscription' && !one.needsLogin && !one.disabled)) return { key: 'providers.factSignedIn' }
    return mine.length > 0 ? { key: 'modelServices.factNeedsLogin' } : { key: 'providers.factSignedOut' }
  }
  const usable = mine.filter((one) => !one.disabled)
  if (mine.length === 0) return { key: 'providers.factUnconfigured' }
  if (usable.length === 0) return { key: 'modelServices.factAllDisabled' }
  return mine.length > 1 ? { key: 'providers.factKeys', vars: { count: mine.length } } : { key: 'providers.factConfigured' }
}

function toneOf(family: ServiceFamily, credentials: readonly ServiceCredential[], known: boolean): StatusTone {
  if (!known) return 'warn'
  if (family.members.some((member) => memberConnected(member, credentials))) return 'ok'
  const stale = family.members.some((member) => credentialsOfMember(member, credentials).length > 0)
  return stale ? 'warn' : 'idle'
}

/** 服务地址的形状:http 或 https 网址(后端判的同一条;后端那一侧仍会再判一次)。 */
export function familyProblemOf(family: ServiceFamily, credentials: readonly ServiceCredential[], known: boolean): Fact | null {
  if (!known) return { key: 'providers.factUnknown' }
  const problems = family.members.map((member) => memberProblemOf(member, credentials))
  if (problems.includes(null)) return null
  return problems.find((problem) => problem?.key !== 'providers.factSignedOut' && problem?.key !== 'modelServices.factNoKey') ?? problems[0] ?? null
}

function memberProblemOf(member: ServiceProvider, credentials: readonly ServiceCredential[]): Fact | null {
  const mine = credentialsOfMember(member, credentials)
  if (member.kind === 'subscription') {
    if (memberConnected(member, credentials)) return null
    return { key: mine.length > 0 ? 'modelServices.factNeedsLogin' : 'providers.factSignedOut' }
  }
  if (mine.length === 0) return member.configured === true ? null : { key: 'modelServices.factNoKey' }
  const usable = mine.filter((one) => !one.disabled)
  const [first] = usable
  if (!first) return { key: 'modelServices.factAllDisabled' }
  return first.failure && usable.every((one) => one.failure) ? { key: failureFact(first.failure).reason } : null
}

export function isServiceAddress(raw: string): boolean {
  try {
    const url = new URL(raw)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

/** 一家在这个工作区里启用着没有:有一种接法启用着就算(开关画开着;关掉是几种接法一起关)。 */
export function familyEnabledOf(family: ServiceFamily): boolean {
  return family.members.some((member) => member.enabled)
}

export function familyConfiguredOf(family: ServiceFamily, credentials: readonly ServiceCredential[]): boolean {
  return family.members.some((member) => (member.configured ?? true) || credentialsOfMember(member, credentials).length > 0)
}

export function familyListedOf(family: ServiceFamily, credentials: readonly ServiceCredential[]): boolean {
  return family.members.some((member) => member.custom !== null || (member.listed ?? (
    member.configured === null || member.enabled || (member.baseUrl?.value ?? null) !== null || credentialsOfMember(member, credentials).length > 0
  )))
}

export function enabledFirst(families: readonly ServiceFamily[], enabledAtOpen: ReadonlyMap<string, boolean>): ServiceFamily[] {
  const first = (family: ServiceFamily): boolean => frozenFlagOf(enabledAtOpen, family.id, familyEnabledOf(family))
  return [...families.filter(first), ...families.filter((family) => !first(family))]
}

/** 一家是不是用户自己加的端点(自定义端点一个端点一家,没有别的接法)。 */
export function familyCustomOf(family: ServiceFamily): boolean {
  return family.members.length > 0 && family.members.every((member) => member.custom !== null)
}

/**
 * 左栏一行一家。副行:每种接法一段名字 + 一段现状(与旧页同一个读法);在这个工作区里停用了的那一家副行只写「已停用」、
 * 状态点灭掉。用户自己加的端点排在「自定义」那一组。
 */
export function serviceRailRowsOf(families: readonly ServiceFamily[], credentials: readonly ServiceCredential[], known: boolean): RailRow[] {
  return families.map((family) => {
    const enabled = familyEnabledOf(family)
    const custom = familyCustomOf(family)
    return {
      familyId: family.id,
      label: family.name,
      initial: initialOf(family.name),
      facts: enabled ? family.members.flatMap((member) => [memberLabelFact(member), memberStateFact(member, credentials, known)]) : [{ key: 'providers.factDisabled' }],
      tone: enabled ? toneOf(family, credentials, known) : 'off',
      group: custom ? ('custom' as const) : ('cloud' as const),
      custom,
    }
  })
}

export function modelListStatusOf(t: TFn, member: ServiceProvider, connected: boolean, modelCount: number): string | null {
  const name = member.name
  const list = member.modelList
  if (list === null) return null
  if (list.refreshing) return t('modelServices.listRefreshing', { name })
  if (!connected) return null
  const fallback = modelCount === 0 ? '' : list.source === 'vendor' ? t('modelServices.listKeepLast') : t('modelServices.listKeepBuiltin')
  const withFallback = (reason: string): string => (fallback ? t('modelServices.listWithFallback', { reason, fallback }) : reason)
  if (list.problem === 'rejected') return withFallback(t('modelServices.listRejected', { name }))
  if (list.problem === 'unreachable') return withFallback(t('modelServices.listUnreachable', { name }))
  if (list.problem === 'failed') return withFallback(t('modelServices.listFailed', { name, status: list.httpStatus ?? '?' }))
  if (list.problem === 'empty') return withFallback(t('modelServices.listEmpty', { name }))
  return null
}

/** 「N 家已接入」的 N:至少有一种接法接上了的家。 */
export function serviceConnectedCountOf(families: readonly ServiceFamily[], credentials: readonly ServiceCredential[]): number {
  return families.filter((family) => family.members.some((member) => memberConnected(member, credentials))).length
}

/** 一种接法 → 旧页那几件认的「模式」。 */
export function serviceModeOf(member: ServiceProvider): ProviderMode {
  return {
    providerId: member.id,
    kind: member.kind === 'subscription' ? 'subscription' : 'api',
    name: member.name,
    requiresApiKey: member.kind === 'apiKey',
    requiresOAuth: member.kind === 'subscription',
    defaultBaseUrl: '',
  }
}

/** 一家 → 旧页那几件认的「家」(左栏检索、详情头读它)。 */
export function serviceFamilyViewOf(family: ServiceFamily): ProviderFamilyView {
  const custom = familyCustomOf(family)
  return { id: family.id, label: family.name, group: custom ? 'custom' : 'cloud', modes: family.members.map(serviceModeOf), description: '', custom }
}

/** 一家里每种接法一格分段器(只有一种接法时详情不画分段器)。 */
export function serviceTabsOf(family: ServiceFamily, credentials: readonly ServiceCredential[], known: boolean): ModeTab[] {
  return family.members.map((member) => ({
    providerId: member.id,
    kind: member.kind === 'subscription' ? 'subscription' : 'api',
    label: memberLabelFact(member),
    state: memberStateFact(member, credentials, known),
  }))
}

/**
 * 一种接法的钥匙池。序号照池序;**「正在用」= 排在最前、没停用的那一把**(新后端只用它,出错不自动换下一把)。
 */
export function servicePoolOf(member: ServiceProvider, credentials: readonly ServiceCredential[]): PoolView {
  const keys = credentialsOfMember(member, credentials).filter((one) => one.kind === 'apiKey')
  // 「正在用」是后端说的(出错换到下一把之后它跟着挪);后端没说时才退回「第一把没停用的」。
  const told = keys.some((one) => one.inUse !== undefined)
  const inUse = told ? keys.find((one) => one.inUse)?.id : keys.find((one) => !one.disabled)?.id
  return {
    rows: keys.map((one, index) => ({
      id: one.id,
      ordinal: index + 1,
      label: one.kind === 'apiKey' ? one.label ?? '' : '',
      authType: 'apiKey' as const,
      preview: one.kind === 'apiKey' ? `••••${one.last4}` : '',
      source: 'user',
      cooling: false,
      disabled: one.disabled,
      inUse: one.id === inUse,
      ...(one.failure ? { failure: { fault: one.failure.fault, at: one.failure.at } } : {}),
    })),
    policy: '',
    policyUnavailable: false,
  }
}

/** 一种订阅接法 → 登录卡认的登录态。`lastError` 是这一家最近一次写失败的原话(退出 / 删账号没成)。 */
export function serviceAuthStatusOf(member: ServiceProvider, credentials: readonly ServiceCredential[], lastError?: string): OAuthStatusResponse {
  const accounts = credentialsOfMember(member, credentials).flatMap((one) =>
    one.kind === 'subscription' ? [{ entryId: one.id, label: one.account, email: one.account, isExpired: one.needsLogin }] : [],
  )
  return {
    success: true,
    providerId: member.id,
    isLoggedIn: accounts.some((account) => !account.isExpired),
    accounts,
    ...(lastError ? { lastError } : {}),
  }
}

/**
 * 订阅账号那一行名字下面的一句:「正在用」(后端说下一次先用它)与上次出错的原因和时刻(「额度用完 · 3 分钟前」;
 * 登录被拒说「登录失效」而不是「钥匙无效」),都没有答 null。
 */
export function serviceAccountNoteOf(t: TFn, member: ServiceProvider, credentials: readonly ServiceCredential[], entryId: string, now: number = Date.now()): string | null {
  const one = credentialsOfMember(member, credentials).find((credential) => credential.id === entryId)
  if (one?.kind !== 'subscription') return null
  const parts: string[] = []
  if (one.inUse) parts.push(t('modelServices.keyInUse'))
  if (one.failure) {
    const fact = failureFact(one.failure, now)
    parts.push(t(fact.when.key, { ...fact.when.vars, reason: t(one.failure.fault === 'invalid' ? 'modelServices.accountFailInvalid' : fact.reason) }))
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

const CURRENCY_SIGN: Readonly<Record<string, string>> = { CNY: '¥', USD: '$', EUR: '€' }

export function moneyText(item: { readonly currency: string; readonly total: string }): string {
  const sign = CURRENCY_SIGN[item.currency]
  return sign ? `${sign}${item.total}` : `${item.total} ${item.currency}`
}

export function balanceFailureText(t: TFn, balance: Extract<ServiceBalance, { state: 'failed' }>): string {
  if (balance.failure === 'unauthorized') return t('modelServices.balanceUnauthorized')
  if (balance.failure === 'timeout') return t('modelServices.balanceTimeout')
  if (balance.failure === 'network') return t('modelServices.balanceNetwork')
  if (balance.failure === 'http') return t('modelServices.balanceHttp', { status: balance.httpStatus ?? '—' })
  if (balance.failure === 'malformed') return t('modelServices.balanceMalformed')
  return balance.message ? t('modelServices.balanceFailedWith', { message: balance.message }) : t('modelServices.balanceFailed')
}

export const LIMIT_NAMES: Readonly<Record<ServiceLimit['window'], MessageKey>> = {
  fiveHour: 'modelServices.limitFiveHour',
  week: 'modelServices.limitWeek',
  month: 'modelServices.limitMonth',
}

const FAULT_WORDS: Readonly<Record<ServiceFailure['fault'], MessageKey>> = {
  invalid: 'modelServices.keyInvalid',
  forbidden: 'modelServices.keyForbidden',
  quota: 'modelServices.keyQuota',
  'rate-limited': 'modelServices.keyRateLimited',
}

const limitsReached = (balance: ServiceBalance | undefined): readonly ServiceLimit[] =>
  balance?.state === 'ok' ? balance.limits.filter((limit) => limit.percent >= 100) : []

export interface KeyStatus {
  readonly word: string
  readonly detail: string
}

export function keyStatusOf(t: TFn, row: PoolRow, balance: ServiceBalance | undefined, now: number = Date.now()): KeyStatus | null {
  if (row.disabled) return { word: t('modelServices.keyDisabled'), detail: t('modelServices.keyDisabledHow') }
  if (!row.failure) return null
  const { reason, when } = failureFact(row.failure, now)
  const failed = { word: t(FAULT_WORDS[row.failure.fault]), detail: t(when.key, { ...when.vars, reason: t(reason) }) }
  const reached = row.failure.fault === 'quota' ? limitsReached(balance) : []
  if (reached.length === 0) return failed
  const resets = reached.flatMap((limit) => (limit.resetsAt === null ? [] : [limit.resetsAt]))
  return {
    word: resets.length === reached.length ? t('modelServices.keyBack', { when: quotaResetShort(t, Math.max(...resets), now) }) : failed.word,
    detail: t('modelServices.limitReached', { limits: reached.map((limit) => t(LIMIT_NAMES[limit.window])).join(t('modelServices.listJoin')) }),
  }
}

export function usageKeysOf(member: ServiceProvider, credentials: readonly ServiceCredential[]): { readonly current: string | null; readonly all: readonly string[] } {
  if (!member.balance) return { current: null, all: [] }
  const { rows } = servicePoolOf(member, credentials)
  const readable = rows.filter((row) => !row.disabled && row.failure?.fault !== 'invalid' && row.failure?.fault !== 'forbidden')
  const active = rows.find((row) => row.inUse) ?? rows.find((row) => !row.disabled)
  const current = readable.find((row) => row.id === active?.id)?.id ?? null
  return { current, all: readable.filter((row) => row.id === current || row.failure?.fault === 'quota').map((row) => row.id) }
}

export function waitsForReset(family: ServiceFamily, credentials: readonly ServiceCredential[], balances: Readonly<Record<string, ServiceBalance>>): boolean {
  return family.members.some((member) => {
    const { current } = usageKeysOf(member, credentials)
    return current !== null && limitsReached(balances[current]).length > 0
  })
}

const NEVER_CONNECTED: ReadonlySet<string> = new Set(['modelServices.factNoKey', 'providers.factSignedOut'])

export function familyIdle(family: ServiceFamily, credentials: readonly ServiceCredential[], known: boolean): boolean {
  const problem = familyProblemOf(family, credentials, known)
  return !familyEnabledOf(family) || (problem !== null && NEVER_CONNECTED.has(problem.key))
}
