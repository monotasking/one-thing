import { ContractError } from '@onething/contract/contract-define'
import { formatLocalTime } from '@onething/contract/session-turns'
import type { WechatStatus } from '@onething/contract/wechat'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { IlinkBase, IlinkMessage } from './wechat-ilink.js'
import { WechatLoginFlow, type WechatGrant } from './wechat-login.js'
import type { WechatLogin } from './wechat-outbox.js'
import { WechatPoller } from './wechat-poller.js'
import type { WechatLanding, WechatLandingSpot } from './wechat-landing.js'
import type { WechatSettings } from './wechat-settings.js'
import type { WechatState } from './wechat-state.js'

export const WECHAT_STATUS_SIGNAL = 'wechat.status'
export const BOT_TOKEN_SECRET = 'bot_token'
export const BASE_URL_SECRET = 'base_url'
export const WECHAT_STALE_PAUSE_MS = 60 * 60_000

export interface WechatBotDeps {
  readonly api: ExtensionApi
  readonly ilink: IlinkBase
  readonly state: WechatState
  readonly landing: WechatLanding
  readonly batch: (messages: readonly IlinkMessage[]) => Promise<void>
  readonly forget: () => Promise<void>
}

export function staleReason(until: number): string {
  return `微信会话超时(iLink 答 -14),${formatLocalTime(until)} 自动重试`
}

export class WechatBot {
  private poller: WechatPoller | null = null
  private lastError: string | null = null
  private lastLanding: WechatLandingSpot | null = null
  private pausedAt: number | null = null
  private loggedIn = false
  private reconciling: Promise<void> = Promise.resolve()
  private readonly loginFlow: WechatLoginFlow

  constructor(private readonly deps: WechatBotDeps) {
    this.loginFlow = new WechatLoginFlow({ api: deps.api, ilink: deps.ilink, confirmed: (grant) => this.confirmed(grant), failed: (reason) => this.fail(reason) })
  }

  async login(): Promise<{ qrcode: string; expiresAt: number }> {
    const pool = await this.deps.api.secrets.status()
    if (pool.state === 'locked') throw new ContractError('CREDENTIALS_LOCKED', `凭证池已锁定(${pool.reason ?? '原因不明'}),微信的登录结果存不进去`)
    return this.loginFlow.start()
  }

  async logout(): Promise<{ loggedOut: boolean }> {
    this.loginFlow.cancel()
    const { secrets } = this.deps.api
    const had = (await secrets.get(BOT_TOKEN_SECRET)) !== null
    await this.stopPolling()
    await secrets.delete(BOT_TOKEN_SECRET)
    await secrets.delete(BASE_URL_SECRET)
    await this.deps.state.clearLogin()
    await this.deps.forget()
    this.pausedAt = null
    this.lastError = null
    this.deps.api.log.info('wechat logged out', { had })
    await this.reconcile()
    return { loggedOut: had }
  }

  async credentials(): Promise<WechatLogin | null> {
    const { secrets } = this.deps.api
    const botToken = await secrets.get(BOT_TOKEN_SECRET)
    this.loggedIn = botToken !== null
    if (botToken === null) return null
    const base = this.deps.ilink.pinned ? this.deps.ilink.base : (await secrets.get(BASE_URL_SECRET)) ?? this.deps.ilink.base
    return { botToken, base }
  }

  async status(): Promise<WechatStatus> {
    await this.credentials()
    return this.snapshot()
  }

  connected(): boolean {
    return this.loggedIn && this.settings().enabled
  }

  settingsChanged(): Promise<void> {
    return this.reconcile()
  }

  spacesChanged(): void {
    const landing = this.deps.landing.spot()
    if (landing.spaceId === this.lastLanding?.spaceId && landing.problem === this.lastLanding.problem) return
    this.emit()
  }

  pausedUntil(): number | null {
    if (this.pausedAt === null) return null
    const until = this.pausedAt + WECHAT_STALE_PAUSE_MS
    return until > this.deps.api.clock.now() ? until : null
  }

  pause(): number {
    const now = this.deps.api.clock.now()
    const current = this.pausedUntil()
    if (current !== null) return current
    this.pausedAt = now
    const until = now + WECHAT_STALE_PAUSE_MS
    this.deps.api.log.warn('wechat session timed out, pausing', { pauseMs: WECHAT_STALE_PAUSE_MS })
    this.fail(staleReason(until))
    return until
  }

  healthy(): void {
    if (this.pausedAt === null || this.pausedUntil() !== null) return
    this.pausedAt = null
    this.lastError = null
    this.deps.api.log.info('wechat session resumed')
    this.emit()
  }

  reconcile(): Promise<void> {
    const run = this.reconciling.then(() => this.reconcileNow())
    this.reconciling = run.catch((err: unknown) => { this.deps.api.log.warn('wechat reconcile failed', { err }) })
    return this.reconciling
  }

  fail(reason: string): void {
    this.lastError = reason
    this.emit()
  }

  async dispose(): Promise<void> {
    await this.loginFlow.close()
    await this.reconciling
    await this.stopPolling()
  }

  private async reconcileNow(): Promise<void> {
    const login = await this.credentials()
    const wanted = this.settings().enabled && login !== null
    if (wanted && this.poller === null && login !== null) {
      if (this.pausedUntil() === null) this.lastError = null
      this.poller = WechatPoller.start({
        api: this.deps.api, state: this.deps.state, login, batch: this.deps.batch,
        stale: () => { this.pause() },
        pausedUntil: () => this.pausedUntil(),
        healthy: () => { this.healthy() },
        failed: (reason) => this.fail(reason),
      })
      this.deps.api.log.info('wechat polling started')
    }
    if (!wanted) await this.stopPolling()
    this.emit()
  }

  private async confirmed(grant: WechatGrant): Promise<void> {
    const { api, state } = this.deps
    const account = { id: grant.botId ?? 'default', name: grant.userId ?? grant.botId ?? '微信机器人' }
    try {
      await this.stopPolling()
      await api.secrets.set(BOT_TOKEN_SECRET, grant.botToken)
      await api.secrets.set(BASE_URL_SECRET, grant.base)
      if (state.account() !== null && state.account()?.id !== account.id) await this.deps.forget()
      await state.setAccount(account)
    } catch (err) {
      api.log.warn('wechat login not saved', { err: err instanceof Error ? err.name : typeof err })
      this.fail(err instanceof ContractError && err.code === 'CREDENTIALS_LOCKED' ? '凭证池已锁定,微信的登录结果没存下来' : `登录结果没存下来:${err instanceof Error ? err.message : String(err)}`)
      return
    }
    this.pausedAt = null
    this.lastError = null
    await this.allowOwner(grant.userId)
    await this.reconcile()
  }

  private async allowOwner(userId: string | null): Promise<void> {
    if (userId === null) return
    const { allowlist } = this.settings()
    if (allowlist.includes(userId)) return
    await this.deps.api.settings.patch({ allowlist: [...allowlist, userId] })
    this.deps.api.log.info('wechat owner allowlisted', { allowlist: allowlist.length + 1 })
  }

  private async stopPolling(): Promise<void> {
    const poller = this.poller
    this.poller = null
    if (poller === null) return
    await poller.stop()
    this.deps.api.log.info('wechat polling stopped')
  }

  private settings(): WechatSettings {
    return this.deps.api.settings.get<WechatSettings>()
  }

  private snapshot(): WechatStatus {
    const settings = this.settings()
    const landing = this.deps.landing.spot()
    this.lastLanding = landing
    return {
      enabled: settings.enabled,
      loggedIn: this.loggedIn,
      account: this.deps.state.account(),
      polling: (this.poller?.running() ?? false) && this.pausedUntil() === null,
      lastError: this.lastError,
      allowlist: settings.allowlist.length,
      space: landing.spaceId,
      spaceProblem: landing.problem,
    }
  }

  private emit(): void {
    this.deps.api.signals.emit(WECHAT_STATUS_SIGNAL, this.snapshot())
  }
}
