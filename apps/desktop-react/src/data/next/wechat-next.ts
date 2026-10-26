import type { ContractClient } from '@onething/client-next/client-next-client'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { wechatContract, wechatStatusSchema, type WechatContract, type WechatStatus } from '@onething/contract/wechat'
import { createMutation, createQuery, type Mutation, type Query } from '../kernel'
import type { WechatBackend, WechatTicket, WechatView } from '../wechat-backend'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **扩展页「微信」详情的新后端那一套**(10-26;接缝 `../wechat-backend.ts`)。
 *
 *  · **读**:`wechat.status` × `settings.get('wechat')`(白名单的名单只在设置里,`status` 只答人数);
 *  · **扫码**:`wechat.login` 答一张码,记在 `ticket` 那一格(离开这一页再回来码还在);后端自己等扫码结果,成了经信号告知 ——
 *    收到 `loggedIn: true` 就把码清掉;
 *  · **写**:开关、移出白名单、换工作区都是 `settings.patch` 那一节的一格(全局节);退出 `wechat.logout`;
 *  · **推送**:`wechat.status`(载荷就是整份状态)→ 就地换状态那几格、名单后台对账;`settings.changed`(`wechat` 那一节)→ 对账;
 *    流重新接上那一拍 → 对账。第一次取数时才订,`close()` 退订。
 */

export type NextWechatFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextWechatDeps {
  readonly wechat: () => Promise<ContractClient<WechatContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextWechatFeed
}

const DEFAULT_DEPS: NextWechatDeps = { wechat: () => nextApi(wechatContract), settings: () => nextApi(settingsContract), stream: nextStream }

const SECTION = 'wechat'

export function wechatViewOf(status: WechatStatus, value: Readonly<Record<string, unknown>>): WechatView {
  const allowlist = Array.isArray(value.allowlist) ? value.allowlist.filter((one): one is string => typeof one === 'string') : []
  return {
    enabled: status.enabled,
    loggedIn: status.loggedIn,
    account: status.account,
    polling: status.polling,
    lastError: status.lastError,
    allowlist,
    space: status.space,
    spaceProblem: status.spaceProblem,
  }
}

export class NextWechatBackend implements WechatBackend {
  readonly #deps: NextWechatDeps
  readonly #status: Query<WechatView>
  readonly #ticket: Query<WechatTicket | null>
  readonly login: Mutation<void, WechatTicket>
  readonly logout: Mutation<void, void>
  readonly setEnabled: Mutation<boolean, void>
  readonly removeContact: Mutation<string, void>
  readonly setSpace: Mutation<string, void>
  #offs: Array<() => void> | undefined

  constructor(deps: NextWechatDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#status = createQuery<WechatView>('wechat.next.status', async () => {
      this.#listen()
      const [status, section] = await Promise.all([(await deps.wechat()).queries.status({}), (await deps.settings()).queries.get({ id: SECTION })])
      return wechatViewOf(status, section.value)
    })
    this.#ticket = createQuery<WechatTicket | null>('wechat.next.ticket', async (ctx) => (ctx.previous as WechatTicket | null | undefined) ?? null)
    const patch = async (value: Record<string, unknown>) => {
      await (await deps.settings()).commands.patch({ id: SECTION, patch: value })
    }
    this.login = createMutation('wechat.next.login', {
      run: async () => {
        const ticket = await (await deps.wechat()).commands.login({})
        this.#ticket.patch(ticket)
        return ticket
      },
    })
    this.logout = createMutation('wechat.next.logout', {
      run: async () => {
        await (await deps.wechat()).commands.logout({})
      },
      settle: () => {
        this.#ticket.patch(null)
        this.#status.invalidate()
      },
    })
    this.setEnabled = createMutation('wechat.next.setEnabled', {
      optimistic: (enabled) => this.#status.patch((prev) => prev && { ...prev, enabled }),
      run: (enabled) => patch({ enabled }),
      settle: () => this.#status.invalidate(),
    })
    this.removeContact = createMutation('wechat.next.removeContact', {
      key: (id) => id,
      optimistic: (id) => this.#status.patch((prev) => prev && { ...prev, allowlist: prev.allowlist.filter((one) => one !== id) }),
      run: async (id) => {
        const section = await (await deps.settings()).queries.get({ id: SECTION })
        const allowlist = Array.isArray(section.value.allowlist) ? section.value.allowlist.filter((one) => one !== id) : []
        await patch({ allowlist })
      },
      settle: () => this.#status.invalidate(),
    })
    this.setSpace = createMutation('wechat.next.setSpace', {
      optimistic: (space) => this.#status.patch((prev) => prev && { ...prev, space }),
      run: (space) => patch({ space }),
      settle: () => this.#status.invalidate(),
    })
  }

  status(): Query<WechatView> {
    return this.#status
  }

  ticket(): Query<WechatTicket | null> {
    return this.#ticket
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('wechat.status', (payload) => {
        const parsed = wechatStatusSchema.safeParse(payload)
        if (!parsed.success) {
          this.#status.invalidate()
          return
        }
        const status = parsed.data
        if (status.loggedIn) this.#ticket.patch(null)
        this.#status.patch((prev) => (prev ? { ...wechatViewOf(status, { allowlist: prev.allowlist }), allowlist: prev.allowlist } : prev))
        if (status.allowlist !== this.#status.get().data?.allowlist.length) this.#status.invalidate()
      }),
      stream.onSignal('settings.changed', (payload) => {
        if ((payload as { id?: unknown } | null)?.id === SECTION) this.#status.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.#status.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.#status.reset()
    this.#ticket.reset()
    for (const mutation of [this.login, this.logout, this.setEnabled, this.removeContact, this.setSpace]) mutation.reset()
  }
}
