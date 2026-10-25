import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { credentialsContract, type CredentialsContract, type CredentialsLockReason as NextLockReason, type CredentialsStatus } from '@onething/contract/credentials'
import type {
  CredentialsLockReason,
  CredentialsStatusPayload,
  SpacesCredentialsStatusResponse,
  SpacesExportCredentialsResponse,
  SpacesImportExportedCredentialsResponse,
} from '@shared/ipc/spaces'
import { currentSpaceId, subscribeCurrentSpace } from '../../workspace/current'
import { messageOf } from '../kernel'
import type { CredentialsPort } from '../credentials-port'
import type { NextStreamFeed } from './environment-next'
import { nextApi, whenNextConnected } from './next-connection'
import { nextStream } from './next-stream'

/**
 * **新后端那一套凭证端口**(S4-c:顶部的「凭证已锁定」横幅与设置 →「工作区」页的导出 / 导入;接缝是
 * `../credentials-port.ts` 的 `CredentialsPort`,在那里挑)。
 *
 * 新契约 `credentials` 按**工作区**说话(`status / export / import` 都带 `spaceId`),这里一律用当前工作区;横幅说的也是
 * 当前工作区那一池。几处与旧后端不一样的,在这里摆成旧端口那一份形状,横幅与设置页一个字不改:
 *  · 状态:`absent`(还没有池子文件)读作 `ready`;原因码只认旧端口认得的那几种(钥匙丢了、钥匙串超时 / 拒绝 / 出错),
 *    别的(钥匙对不上、文件读不出)不给原因码,横幅只说那一句标题(不猜);
 *  · 「重试」:新后端每次读池子都现读主密钥,重试就是再问一次状态;
 *  · 推送:`credentials.locked / unlocked` 只收当前工作区的;换了工作区再问一次;
 *  · 导出:一次一个工作区,**订阅登录不在里面**(只带账号不带令牌,换电脑后要重新登录)—— `exportOmitsLogins`
 *    让导出对话框多说这一句;口令不对答 `CREDENTIALS_BAD_PASSPHRASE`,换成旧端口那个码 `WRONG_PASSPHRASE`。
 */

const KNOWN_REASONS: Readonly<Partial<Record<NextLockReason, CredentialsLockReason>>> = {
  'key-missing': 'key-missing',
  'keychain-timeout': 'keychain-timeout',
  'keychain-denied': 'keychain-denied',
  'keychain-failed': 'keychain-failed',
}

/** 新契约的状态 → 旧端口那一份形状。纯函数。 */
export function credentialsStatusPayloadOf(status: CredentialsStatus): CredentialsStatusPayload {
  const reason = status.reason ? KNOWN_REASONS[status.reason] : undefined
  return {
    tier: status.keyring,
    state: status.state === 'locked' ? 'locked' : 'ready',
    ...(status.state === 'locked' && reason ? { reason } : {}),
    encryption: status.keyring === 'none' ? 'none' : 'master-key',
  }
}

/** 导出文件的名字:`onething-credentials-<工作区>-<日期>.json`。 */
export function exportFileNameOf(spaceId: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `onething-credentials-${spaceId}-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}.json`
}

export interface NextCredentialsDeps {
  readonly api: () => Promise<ContractClient<CredentialsContract>>
  readonly stream: () => NextStreamFeed
  readonly ready: () => Promise<unknown>
  readonly spaceId: () => string
  readonly onSpaceChange: (listener: () => void) => () => void
  readonly now: () => Date
}

const DEFAULT_DEPS: NextCredentialsDeps = {
  api: () => nextApi(credentialsContract),
  stream: nextStream,
  ready: whenNextConnected,
  spaceId: currentSpaceId,
  onSpaceChange: (listener) => subscribeCurrentSpace(() => listener()),
  now: () => new Date(),
}

export class NextCredentialsPort implements CredentialsPort {
  readonly #deps: NextCredentialsDeps
  readonly exportOmitsLogins = true
  /** 最近一次问到的档位(解锁推送只带工作区,档位从这里补)。 */
  #tier: CredentialsStatusPayload['tier'] = 'file'

  constructor(deps: NextCredentialsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  ready(): Promise<unknown> {
    return this.#deps.ready()
  }

  async status(): Promise<SpacesCredentialsStatusResponse> {
    try {
      const status = credentialsStatusPayloadOf(await (await this.#deps.api()).queries.status({ spaceId: this.#deps.spaceId() }))
      this.#tier = status.tier
      return { success: true, status }
    } catch (error) {
      return { success: false, error: messageOf(error), ...(error instanceof ContractError ? { code: error.code } : {}) }
    }
  }

  unlock(): Promise<SpacesCredentialsStatusResponse> {
    return this.status()
  }

  async exportCredentials(passphrase: string): Promise<SpacesExportCredentialsResponse> {
    const spaceId = this.#deps.spaceId()
    try {
      const { bundle } = await (await this.#deps.api()).commands.export({ passphrase, spaceId })
      return { success: true, data: bundle, fileName: exportFileNameOf(spaceId, this.#deps.now()) }
    } catch (error) {
      return { success: false, error: messageOf(error), ...(error instanceof ContractError ? { code: error.code } : {}) }
    }
  }

  async importCredentials(passphrase: string, data: string): Promise<SpacesImportExportedCredentialsResponse> {
    try {
      const { imported } = await (await this.#deps.api()).commands.import({ bundle: data, passphrase, spaceId: this.#deps.spaceId() })
      return { success: true, imported }
    } catch (error) {
      const code = error instanceof ContractError ? error.code : undefined
      return { success: false, error: messageOf(error), ...(code ? { code: code === 'CREDENTIALS_BAD_PASSPHRASE' ? 'WRONG_PASSPHRASE' : code } : {}) }
    }
  }

  onLockPush(callback: (status: CredentialsStatusPayload) => void): () => void {
    const stream = this.#deps.stream()
    const mine = (payload: unknown): boolean => (payload as { spaceId?: unknown } | null)?.spaceId === this.#deps.spaceId()
    const requery = (): void => {
      void this.status().then((response) => {
        if (response.success && response.status) callback(response.status)
      })
    }
    const offs = [
      stream.onSignal('credentials.locked', (payload) => {
        if (mine(payload)) requery()
      }),
      stream.onSignal('credentials.unlocked', (payload) => {
        if (mine(payload)) callback({ tier: this.#tier, state: 'ready', encryption: this.#tier === 'none' ? 'none' : 'master-key' })
      }),
      stream.onReady(({ first }) => {
        if (!first) requery()
      }),
      this.#deps.onSpaceChange(requery),
    ]
    return () => {
      for (const off of offs) off()
    }
  }
}
