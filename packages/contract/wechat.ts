import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const wechatStatusSchema = z.object({
  enabled: z.boolean(),
  loggedIn: z.boolean(),
  account: z.object({ id: z.string(), name: z.string() }).nullable(),
  polling: z.boolean(),
  lastError: z.string().nullable(),
  allowlist: z.number(),
  space: z.string(),
  spaceProblem: z.string().nullable(),
})

export type WechatStatus = z.infer<typeof wechatStatusSchema>

export const wechatContract = defineContract('wechat', '微信(扩展 wechat 的):扫码登录一个微信机器人(iLink),扫码的人自动进白名单,开着时长轮询收消息;白名单里的联系人每人一个当前会话(带渠道的项目会话,没有工作目录),会话里写给 #微信 的话和文件、还有授权提示才发给对方,发送先落待发、断线或重启后按顺序补发;会话在跑时对方看到「正在输入」;对方在微信里回数字批授权。机器人令牌存在凭证池里(secret 条目),不落明文。', {
  commands: {
    login: {
      description: '开始扫码登录:向 iLink 取一张二维码,答 qrcode(给人扫的内容或网址,CLI 打出来在手机微信里打开或扫)与到期时刻 expiresAt;后端自己等扫码结果,成了把机器人令牌存进凭证池、把扫码那位的 iLink 用户 id 加进 wechat.allowlist(已在就不动)、开着就开始收消息,经信号 wechat.status 告知。再调一次会取消上一次在等的登录',
      input: z.object({}),
      output: z.object({ qrcode: z.string(), expiresAt: z.number() }),
    },
    logout: {
      description: '登出:停止收消息,删掉凭证池里的机器人令牌、本机记的游标、联系人的 context_token、待发队列与授权记录;loggedOut 说原来有没有登录',
      input: z.object({}),
      output: z.object({ loggedOut: z.boolean() }),
    },
  },
  queries: {
    status: {
      description: '设置开没开、登没登录、登录的机器人账号(iLink 不给昵称,name 是扫码那位的 iLink 用户 id)、在不在收消息(iLink 答 -14 暂停的那一小时里为 false)、最近一次出错的原因(null = 没出过错;-14 时写几点自动重试)、白名单里几位;space 是微信里新开的会话现在落在哪个空间(设置 wechat.space,缺省 default),设置的空间不在或正在删时落回缺省空间、spaceProblem 写明原因(没问题为 null)',
      input: z.object({}),
      output: wechatStatusSchema,
    },
  },
  signals: {
    'wechat.status': { description: '登录、收消息或出错的状态变了', payload: wechatStatusSchema, recover: 'status' },
  },
  errors: {
    WECHAT_QRCODE_FAILED: '取不到登录二维码:iLink 连不上或答得不对(原因在 message)',
    CREDENTIALS_LOCKED: '凭证池已锁定,登录结果存不进去;先让凭证池解开',
  },
})

export type WechatContract = typeof wechatContract
