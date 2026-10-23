import { z } from 'zod'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'

export const WECHAT_SETTINGS_VERSION = 1

export const wechatSettingsSchema = z.object({
  enabled: z.boolean().default(false).describe('打开并且登录了微信,就接收白名单里联系人发来的消息,并把回答发回给他们。'),
  allowlist: z.array(z.string().min(1)).default([]).describe('只收这几位联系人的消息(填对方的用户 id);一位都没填时,谁的消息都不收。'),
  space: z.string().min(1).default(DEFAULT_SPACE_ID).describe('微信里新开的会话落在哪个空间(填空间的 id);这个空间不在或正在删时,先落在缺省空间。'),
})

export interface WechatSettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly allowlist: readonly string[]
  readonly space: string
}
