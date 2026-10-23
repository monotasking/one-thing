import { ContractError } from '@onething/contract/contract-define'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { fetchQrcode, fetchQrcodeStatus, redirectBaseOf, type IlinkBase, type IlinkQrcodeStatus } from './wechat-ilink.js'
import { deadline, pause } from './wechat-wait.js'

export const WECHAT_QRCODE_TTL_MS = 5 * 60_000
const QRCODE_FETCH_TIMEOUT_MS = 15_000
const STATUS_LONG_POLL_MS = 35_000
const STATUS_GAP_MS = 1_000

export interface WechatGrant {
  readonly botToken: string
  readonly base: string
  readonly botId: string | null
  readonly userId: string | null
}

export interface WechatLoginDeps {
  readonly api: ExtensionApi
  readonly ilink: IlinkBase
  readonly confirmed: (grant: WechatGrant) => Promise<void>
  readonly failed: (reason: string) => void
}

type StatusStep =
  | { readonly kind: 'wait' }
  | { readonly kind: 'redirect'; readonly base: string }
  | { readonly kind: 'confirmed'; readonly grant: WechatGrant }
  | { readonly kind: 'failed'; readonly reason: string }

export function statusStep(status: IlinkQrcodeStatus, base: string, ilink: IlinkBase): StatusStep {
  switch (status.status) {
    case 'confirmed':
    case 'binded_redirect':
      if (status.botToken === null) return { kind: 'failed', reason: status.status === 'confirmed' ? '扫码确认了,但 iLink 没给机器人令牌' : '这个微信已经绑过机器人,但 iLink 没给令牌;在微信里解绑后重新 wechat login' }
      return { kind: 'confirmed', grant: { botToken: status.botToken, base: ilink.pinned ? ilink.base : status.baseUrl ?? base, botId: status.botId, userId: status.userId } }
    case 'expired':
      return { kind: 'failed', reason: '二维码过期了,重新 wechat login' }
    case 'need_verifycode':
      return { kind: 'failed', reason: '这次扫码要配对码验证,onething 还不支持' }
    case 'verify_code_blocked':
      return { kind: 'failed', reason: '配对码验证被拦了,重新 wechat login' }
    case 'scaned_but_redirect': {
      const redirected = ilink.pinned ? null : redirectBaseOf(status.redirectHost ?? undefined)
      return redirected === null ? { kind: 'wait' } : { kind: 'redirect', base: redirected }
    }
    default:
      return { kind: 'wait' }
  }
}

export class WechatLoginFlow {
  private attempt: AbortController | null = null
  private waiting: Promise<void> = Promise.resolve()
  private readonly closed = new AbortController()

  constructor(private readonly deps: WechatLoginDeps) {}

  async start(): Promise<{ qrcode: string; expiresAt: number }> {
    this.cancel()
    const { api, ilink } = this.deps
    const limit = deadline(api.clock, QRCODE_FETCH_TIMEOUT_MS, this.closed.signal)
    let qrcode: Awaited<ReturnType<typeof fetchQrcode>>
    try {
      qrcode = await fetchQrcode(ilink.base, limit.signal)
    } catch (err) {
      api.log.warn('wechat qrcode fetch failed', { err: limit.timedOut() ? 'timeout' : errorName(err) })
      throw new ContractError('WECHAT_QRCODE_FAILED', `取不到登录二维码:${limit.timedOut() ? '超时' : errorText(err)}`)
    } finally {
      limit.clear()
    }
    const expiresAt = api.clock.now() + WECHAT_QRCODE_TTL_MS
    const attempt = new AbortController()
    this.attempt = attempt
    api.log.info('wechat login pending', { expiresAt })
    const waited = this.wait(qrcode.qrcode, expiresAt, attempt.signal).catch((err: unknown) => {
      api.log.warn('wechat login wait crashed', { err: errorName(err) })
      this.deps.failed('等扫码结果时出错了,重新 wechat login')
    })
    this.waiting = Promise.all([this.waiting, waited]).then(() => undefined)
    return { qrcode: qrcode.content, expiresAt }
  }

  cancel(): void {
    this.attempt?.abort()
    this.attempt = null
  }

  async close(): Promise<void> {
    this.cancel()
    this.closed.abort()
    await this.waiting
  }

  private async wait(qrcode: string, expiresAt: number, signal: AbortSignal): Promise<void> {
    const { api, ilink } = this.deps
    let base = ilink.base
    while (!signal.aborted) {
      const left = expiresAt - api.clock.now()
      if (left <= 0) {
        this.finish(signal, '二维码过期了,重新 wechat login')
        return
      }
      const limit = deadline(api.clock, Math.min(STATUS_LONG_POLL_MS, left), signal)
      let status: IlinkQrcodeStatus | null
      try {
        status = await fetchQrcodeStatus(base, qrcode, limit.signal)
      } catch {
        status = null
      } finally {
        limit.clear()
      }
      if (signal.aborted) return
      const step = status === null ? { kind: 'wait' as const } : statusStep(status, base, ilink)
      if (step.kind === 'redirect') {
        base = step.base
        continue
      }
      if (step.kind === 'confirmed') {
        this.attempt = null
        api.log.info('wechat login confirmed')
        await this.deps.confirmed(step.grant)
        return
      }
      if (step.kind === 'failed') {
        this.finish(signal, step.reason)
        return
      }
      await pause(api.clock, STATUS_GAP_MS, signal)
    }
  }

  private finish(signal: AbortSignal, reason: string): void {
    if (signal.aborted) return
    this.attempt = null
    this.deps.api.log.info('wechat login failed', { reason })
    this.deps.failed(reason)
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err
}
