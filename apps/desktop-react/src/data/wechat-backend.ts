import type { Mutation, Query } from './kernel'

/**
 * **扩展页「微信」详情的数据层接缝**(10-26)。只有新后端有微信这件事(契约 `wechat`:`login` 扫码、`status`、`logout`,信号
 * `wechat.status`;设置 `wechat` 那一节:开关、白名单、消息进哪个工作区),所以只有一套实现 `next/wechat-next.ts`,由
 * `wechat-source.ts` 经 `chooseBackend({ next })` 挑。
 */

export interface WechatView {
  /** 设置里开没开(开着且登录了才收消息)。 */
  readonly enabled: boolean
  readonly loggedIn: boolean
  /** 登录的那个账号(iLink 不给昵称,名字是扫码那位的用户 id)。 */
  readonly account: { readonly id: string; readonly name: string } | null
  /** 此刻在不在收消息(暂停的那一小时里是 false)。 */
  readonly polling: boolean
  /** 最近一次出错的原话(没出过错为 null)。 */
  readonly lastError: string | null
  /** 白名单里的联系人 id。 */
  readonly allowlist: readonly string[]
  /** 微信里新开的会话落在哪个工作区(设置里那一格)。 */
  readonly space: string
  /** 设置的工作区不在或正在删时的原话(没问题为 null)。 */
  readonly spaceProblem: string | null
}

/** 一张登录用的二维码。 */
export interface WechatTicket {
  /** 给人扫的内容(网址或一串字)。 */
  readonly qrcode: string
  readonly expiresAt: number
}

export interface WechatBackend {
  status(): Query<WechatView>
  /** 此刻在等扫的那张码(没有为 null)。登录成了自己清掉。 */
  ticket(): Query<WechatTicket | null>
  /** 取一张码开始扫码登录(再取一次会取消上一张)。 */
  readonly login: Mutation<void, WechatTicket>
  readonly logout: Mutation<void, void>
  /** 开 / 关收消息。乐观翻,失败回滚。 */
  readonly setEnabled: Mutation<boolean, void>
  /** 把一位联系人移出白名单。忙态格子是联系人 id。 */
  readonly removeContact: Mutation<string, void>
  /** 换消息进的工作区。 */
  readonly setSpace: Mutation<string, void>
}
