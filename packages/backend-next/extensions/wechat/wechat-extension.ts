import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { wechatContract } from '@onething/contract/wechat'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { WechatBot } from './wechat-bot.js'
import { WECHAT_CHANNEL, WechatConversations } from './wechat-conversations.js'
import { ILINK_BASE_ENV, ilinkBaseFrom } from './wechat-ilink.js'
import { WechatInbound } from './wechat-inbound.js'
import { WechatOutbox } from './wechat-outbox.js'
import { WECHAT_SETTINGS_VERSION, wechatSettingsSchema } from './wechat-settings.js'
import { WechatState } from './wechat-state.js'

export const wechatExtension = defineExtension({
  manifest: {
    id: 'wechat',
    name: '微信',
    version: '0.0.0',
    description: '微信渠道(iLink 机器人协议,渠道 id wechat):设置 wechat.enabled(缺省关)开着且登录了就长轮询收消息;wechat.allowlist 是认的联系人 id,缺省空 = 谁都不认。登录:CLI 跑 onething-next wechat login,打出的 qrcode 是给人扫的内容或网址(在手机微信里扫或打开),后端自己等扫码结果,onething-next wechat status 看 loggedIn;确认后拿到的机器人令牌与地址存进凭证池(secret 条目,不落明文),wechat logout 删掉。收:getupdates 带游标(游标、联系人最新的 context_token、处理到的收件 seq 存在 truth 存储),白名单外的消息丢掉、不写收件账本、日志只记条数;每人每分钟超过 10 条的多出部分丢掉;非文字、群聊、机器人自己发的不收。「新会话」(或 /new)给这位联系人另开一个会话并回「已开新会话」;别的先记进收件账本(去重键是消息 id),再进这位联系人的当前会话(渠道 wechat、对方是他的会话里最新建的、没归档没删的那个;没有就建 chat 会话,标题「微信 · <名字>」)。发:微信会话里每一轮收场(不论这一轮是微信来的还是桌面上打的)都把这一轮模型的最终回复发回对方,带对方最近一条消息给的 context_token,2000 字一段、段间至少 1 秒,ret -2 按 3 秒 × 次数退避、最多 4 次;这一轮失败、中止或被拒就发「这一轮没成:<一句原因>」;拿不到 context_token 或发送失败记进 status 的 lastError 与日志、不重放。微信会话的工具面是空的(environment 写 noTools,压过 agent 的挑选与按需加载)。iLink 答 -14(登录过期)就停轮询、lastError 写明要重新登录;网络错按 3 秒 × 次数退避(封顶 30 秒)重试。环境变量 ONETHING_NEXT_WECHAT_ILINK_BASE 只在是 http://127.0.0.1:<端口> 时生效(测试与冒烟的假 iLink;这时登录、收、发全走它),别的值记一行 warn 忽略。契约 wechat:login / logout 命令、status 查询、信号 wechat.status。日志不记消息正文、令牌与 context_token。不做群聊、图片语音文件、正在输入。',
    storage: { kinds: ['truth'] },
    settings: { version: WECHAT_SETTINGS_VERSION, schema: wechatSettingsSchema },
    channels: [WECHAT_CHANNEL],
  },
  async activate(api) {
    const ilink = ilinkBaseFrom(process.env[ILINK_BASE_ENV])
    if (ilink.ignored) api.log.warn('wechat ilink base override is not loopback, ignored', { env: ILINK_BASE_ENV })
    const state = await WechatState.open(api)
    const source = api.inbox.registerSource()
    const bot: WechatBot = new WechatBot({ api, ilink, state, batch: (messages): Promise<void> => inbound.accept(messages) })
    const failed = (reason: string): void => { bot.fail(reason) }
    const outbox = new WechatOutbox({ api, state, login: () => bot.credentials(), failed })
    const conversations = new WechatConversations({ api, outbox, failed })
    const inbound: WechatInbound = new WechatInbound({ api, source, state, handle: (event) => conversations.handle(event) })
    api.onDispose(async () => {
      await bot.dispose()
      await outbox.close()
      await state.flushed()
    })
    api.stages.transform('environment', (environment) => (environment.channel?.id === WECHAT_CHANNEL ? { noTools: true } : {}))
    api.sessions.observe(({ sessionId, record }) => conversations.observe(sessionId, record))
    await inbound.recover()
    api.settings.onChange((_value, keys) => { void bot.settingsChanged(keys) })
    await bot.reconcile()
    const routes = new Hono()
    routes.post('/api/wechat/login', zValidator('json', wechatContract.commands.login.input, invalidInput), async (c) => c.json(await bot.login()))
    routes.post('/api/wechat/logout', zValidator('json', wechatContract.commands.logout.input, invalidInput), async (c) => c.json(await bot.logout()))
    routes.post('/api/wechat/status', zValidator('json', wechatContract.queries.status.input, invalidInput), async (c) => c.json(await bot.status()))
    api.http.mount(routes, [wechatContract])
  },
})
