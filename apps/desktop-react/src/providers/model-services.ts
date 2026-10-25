import type { OAuthStatusResponse } from '@shared/ipc/oauth'
import type { TFn } from '../i18n'
import type { ServiceBalance, ServiceCredential, ServiceProvider } from '../data/provider-settings'
import type { PoolView } from './projection'
import { initialOf } from './projection'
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

/** 左栏一行一家。副行:每种接法一段名字 + 一段现状(与旧页同一个读法)。 */
export function serviceRailRowsOf(families: readonly ServiceFamily[], credentials: readonly ServiceCredential[], known: boolean): RailRow[] {
  return families.map((family) => ({
    familyId: family.id,
    label: family.name,
    initial: initialOf(family.name),
    facts: family.members.flatMap((member) => [memberLabelFact(member), memberStateFact(member, credentials, known)]),
    tone: toneOf(family, credentials, known),
    group: 'cloud' as const,
    custom: false,
  }))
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
  return { id: family.id, label: family.name, group: 'cloud', modes: family.members.map(serviceModeOf), description: '', custom: false }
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
  const inUse = keys.find((one) => !one.disabled)?.id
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

const CURRENCY_SIGN: Readonly<Record<string, string>> = { CNY: '¥', USD: '$', EUR: '€' }

/** 查余额的结果在那一行副行上写什么。没查过 = null(不画)。 */
export function balanceTextOf(t: TFn, balance: ServiceBalance | undefined): string | null {
  if (!balance) return null
  if (balance.state === 'checking') return t('modelServices.balanceChecking')
  if (balance.state === 'ok') {
    const amounts = balance.items.map((item) => (CURRENCY_SIGN[item.currency] ? `${CURRENCY_SIGN[item.currency]}${item.total}` : `${item.total} ${item.currency}`))
    const text = t('modelServices.balanceAmount', { amount: amounts.join(' · ') || '—' })
    return balance.available ? text : t('modelServices.balanceShort', { text })
  }
  if (balance.failure === 'unauthorized') return t('modelServices.balanceUnauthorized')
  if (balance.failure === 'timeout') return t('modelServices.balanceTimeout')
  if (balance.failure === 'network') return t('modelServices.balanceNetwork')
  if (balance.failure === 'http') return t('modelServices.balanceHttp', { status: balance.httpStatus ?? '—' })
  if (balance.failure === 'malformed') return t('modelServices.balanceMalformed')
  return balance.message ? t('modelServices.balanceFailedWith', { message: balance.message }) : t('modelServices.balanceFailed')
}
