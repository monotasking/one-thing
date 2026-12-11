import type { Mutation, Query } from './kernel'


export interface WechatView {
  readonly enabled: boolean
  readonly loggedIn: boolean
  readonly account: { readonly id: string; readonly name: string } | null
  readonly polling: boolean
  readonly lastError: string | null
  readonly allowlist: readonly string[]
  readonly space: string
  readonly spaceProblem: string | null
}

export interface WechatTicket {
  readonly qrcode: string
  readonly expiresAt: number
}

export interface WechatBackend {
  status(): Query<WechatView>
  ticket(): Query<WechatTicket | null>
  readonly login: Mutation<void, WechatTicket>
  readonly logout: Mutation<void, void>
  readonly setEnabled: Mutation<boolean, void>
  readonly removeContact: Mutation<string, void>
  readonly setSpace: Mutation<string, void>
}
