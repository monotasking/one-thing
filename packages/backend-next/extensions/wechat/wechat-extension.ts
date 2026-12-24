import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { wechatContract } from '@onething/contract/wechat'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { WechatApprovals } from './wechat-approvals.js'
import { WechatBot } from './wechat-bot.js'
import { wechatChannel } from './wechat-channel.js'
import { WECHAT_CHANNEL, WechatConversations } from './wechat-conversations.js'
import { ILINK_BASE_ENV, ilinkBaseFrom } from './wechat-ilink.js'
import { WechatInbound } from './wechat-inbound.js'
import { WechatLanding } from './wechat-landing.js'
import { WechatOutbox } from './wechat-outbox.js'
import { WECHAT_SETTINGS_VERSION, wechatSettingsSchema } from './wechat-settings.js'
import { WechatState } from './wechat-state.js'
import { WechatTyping } from './wechat-typing.js'

export const wechatExtension = defineExtension({
  manifest: {
    id: 'wechat',
    name: '微信',
    version: '0.0.0',
    description: '微信渠道(iLink 机器人协议,渠道 id wechat):设置 wechat.enabled(缺省关)开着且登录了就长轮询收消息;wechat.allowlist 是认的联系人 id,缺省空 = 谁都不认,扫码登录的那个人确认后自动加进去(已在就不动),别的联系人要手动加。登录:CLI 跑 onething-next wechat login,打出的 qrcode 是给人扫的内容或网址(在手机微信里扫或打开),后端自己等扫码结果,onething-next wechat status 看 loggedIn;确认后拿到的机器人令牌与地址存进凭证池(secret 条目,不落明文),wechat logout 删掉,连同待发队列与授权记录。收:getupdates 带游标(游标、联系人最新的 context_token、处理到的收件 seq 存在 truth 存储),白名单外的消息丢掉、不写收件账本、日志只记条数;每人每分钟超过 10 条的多出部分丢掉;群聊(带 group_id)一律丢掉、日志记条数;非文字、机器人自己发的不收。「新会话」(或 /new)给这位联系人另开一个会话并回「已开新会话」;批授权的回复(见下)不进会话;别的先记进收件账本(去重键是消息 id),再进这位联系人的当前会话(落点空间里渠道 wechat、对方是他的会话中最新建的、没归档没删的那个;整个微信只落在一个空间:设置 wechat.space 那个(缺省 default),那个空间不在或正在删时是缺省空间、记一行 warn,wechat.status 的 space / spaceProblem 看得出来;改了 wechat.space 当场生效,他在别的空间的会话不再算当前会话;落点里没有就建 project 会话(带渠道、不带工作目录),标题「微信 · <名字>」;旧的 chat 微信会话照旧能落,不迁;挑好的会话在发进去之前被删了(发送答 SESSION_NOT_FOUND,比如删空间连带软删了它)就按同样的规则重新挑,最多挑 3 次,仍不行才记一行 warn、写 lastError,收件处理点照样前进;空间建了删了让落点变了就重发一次 wechat.status)。发:要发的每一条(write #微信 写的话与文件、授权提示、回执)先记进这位联系人自己的待发队列(truth 存储里一人一个文件 outbox-<哈希>.json,原子写,按 id 去重),一段一段发、每发成一段记一笔,整条发完才从待发里清掉并记进已发的 id;一人一条队列,一位退避不拖慢别人;后端重启后先接着发待发里没发完的(从没发的那段起),再收新消息;每个微信会话记一个「转到账本第几条」的水位(relayed.json),重启时按水位从会话账本补上停机那会儿扩展没看到的授权提示(按 id 去重)。往微信发话只有一条路:会话里的模型调 write #微信(这只扩展登记成一个渠道,名字由核心给:渠道 wechat 的会话写给它的对方;别的项目与编程会话写给扫码登录的那个人,他要先在微信里发来过一句话;线程没有这个名字;没登录或没打开时表里没有它,写了当场报错),content 发文字,from 发文件(按 iLink 的 CDN 流程:getuploadurl → AES-128-ECB 加密后 POST 到 CDN、回答头 x-encrypted-param 是下载参数 → sendmessage 带 image_item 或 file_item;image/* 按图片、其余按文件;最大 20MB;有 content 时它做第一个文件的说明);一轮的回复、通知都不自动发。微信会话里的通知只有 permission 发授权提示「【来源】要<做什么>:<标题>。回 1 允许,回 2 拒绝」(<做什么> 由效果翻成人话:写文件、跑命令……,没对照的原样写;发的时候这位联系人还有别的在等,就带编号「#n …回「n 1」允许,回「n 2」拒绝」)。批授权:这位联系人只有一条在等时回 1 允许、2 拒绝;几条在等时回「n 1」/「n 2」,只回一个数字就回一句列出在等的几条问是哪一条、不猜;经 api.sessions.respondPermission 落定(记 by ext:wechat,核心只认这位联系人的渠道会话发起的那条),答成了回「已允许」/「已拒绝」,那条已在别处答了、超时了或那一轮中止了就回「这条授权已经处理过了」;编号按联系人递增、存在 truth 存储(approvals.json),过期的编号同样答「已经处理过了」。发送带对方最近一条消息给的 context_token,2000 字一段、段间至少 1 秒;ret -2 按 3 秒 × 次数退避、最多 4 次;网络错、超时、HTTP 5xx、限流用完都留在待发里按 3 秒起翻倍(封顶 5 分钟)重发;没登录、拿不到 context_token、别的 ret、HTTP 4xx、文件读不到或超限就丢掉这一条;都记进 status 的 lastError 与日志。iLink 答 -14(会话超时)照官方插件处理:不清登录、不要求重扫,收与发都暂停 1 小时后自动重试,lastError 写「微信会话超时(iLink 答 -14),<时刻> 自动重试」,暂停期间 polling 为 false;只有 wechat logout 才清登录。getupdates 的网络错按 3 秒 × 次数退避(封顶 30 秒)重试。微信会话是渠道会话,工具面由 agent 扩展的 channel 那一格定(内置那只与项目相同:开线程、读、写 #名字,没有 bash),这只扩展不碰工具面。环境变量 ONETHING_NEXT_WECHAT_ILINK_BASE 只在是 http://127.0.0.1:<端口> 时生效(测试与冒烟的假 iLink;这时登录、收、发与 CDN 上传全走它,getuploadurl 给的完整上传地址不在它上面就不传),别的值记一行 warn 忽略。契约 wechat:login / logout 命令、status 查询、信号 wechat.status。日志不记消息正文、令牌、context_token 与文件内容。过程:这位联系人的会话自己在跑时显示「正在输入」(getconfig 取票、sendtyping 每 5 秒续一次、停下或等授权时取消);线程在跑不显示;发不出去只记日志、一分钟后再试,不进 lastError,也不拿普通消息代替。不做群聊、收图片语音文件;协议里的工具调用消息(类型 11 / 12)不发。',
    texts: ['wechat-channel.md'],
    storage: { kinds: ['truth'] },
    settings: { version: WECHAT_SETTINGS_VERSION, schema: wechatSettingsSchema },
    channels: [WECHAT_CHANNEL],
  },
  async activate(api) {
    const ilink = ilinkBaseFrom(process.env[ILINK_BASE_ENV])
    if (ilink.ignored) api.log.warn('wechat ilink base override is not loopback, ignored', { env: ILINK_BASE_ENV })
    const state = await WechatState.open(api)
    const approvals = await WechatApprovals.open(api)
    const source = api.inbox.registerSource()
    const landing = new WechatLanding(api)
    const bot: WechatBot = new WechatBot({
      api, ilink, state, landing,
      batch: (messages): Promise<void> => inbound.accept(messages),
      forget: async (): Promise<void> => {
        typing.forget()
        await outbox.clear()
        await approvals.clear()
      },
    })
    const failed = (reason: string): void => { bot.fail(reason) }
    const outbox = await WechatOutbox.open({
      api, state, ilink, failed,
      login: () => bot.credentials(),
      pausedUntil: () => bot.pausedUntil(),
      stale: () => bot.pause(),
      wanted: (ask) => approvals.waiting(ask.sessionId, ask.requestId),
    })
    const typing = new WechatTyping({ api, state, login: () => bot.credentials(), pausedUntil: () => bot.pausedUntil() })
    api.channels.register(wechatChannel({ api, channelId: WECHAT_CHANNEL, bot, state, outbox, typing }))
    const conversations = new WechatConversations({ api, outbox, approvals, state, landing, failed })
    const inbound: WechatInbound = new WechatInbound({ api, source, state, handle: (event) => conversations.handle(event) })
    api.onDispose(async () => {
      await typing.close()
      await bot.dispose()
      await outbox.close()
      await approvals.flushed()
      await state.flushed()
    })
    api.sessions.observe(({ sessionId, record }) => conversations.observe(sessionId, record))
    await conversations.catchUp()
    await approvals.refresh()
    await inbound.recover()
    api.settings.onChange(() => { void bot.settingsChanged() })
    await landing.watch(() => { bot.spacesChanged() })
    await bot.reconcile()
    const routes = new Hono()
    routes.post('/api/wechat/login', zValidator('json', wechatContract.commands.login.input, invalidInput), async (c) => c.json(await bot.login()))
    routes.post('/api/wechat/logout', zValidator('json', wechatContract.commands.logout.input, invalidInput), async (c) => c.json(await bot.logout()))
    routes.post('/api/wechat/status', zValidator('json', wechatContract.queries.status.input, invalidInput), async (c) => c.json(await bot.status()))
    api.http.mount(routes, [wechatContract])
  },
})
