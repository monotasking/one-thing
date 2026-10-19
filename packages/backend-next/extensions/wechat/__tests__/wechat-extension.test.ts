import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { wechatContract, type WechatStatus } from '@onething/contract/wechat'
import type { SessionCard } from '@onething/contract/session'
import { createManualClock } from '@onething/backend-next/clock'
import { CredentialsPool } from '@onething/backend-next/credentials'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { buildWorld, type World, type WorldOptions } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { threadsExtension } from '../../threads/threads-extension.js'
import { WECHAT_STATUS_SIGNAL } from '../wechat-bot.js'
import { WECHAT_CHANNEL } from '../wechat-conversations.js'
import { wechatExtension } from '../wechat-extension.js'
import { ILINK_BASE_ENV } from '../wechat-ilink.js'
import { FAKE_BOT_TOKEN, startFakeIlink, textMessage, type FakeIlink } from './wechat-fake-ilink.js'

let world: World | null = null
let ilink: FakeIlink | null = null
let logLines: string[] = []

afterEach(async () => {
  await world?.dispose()
  world = null
  await ilink?.close()
  ilink = null
  vi.unstubAllEnvs()
})

interface Rig {
  readonly w: World
  readonly fake: FakeIlink
  readonly wechat: ContractClient<typeof wechatContract>
  readonly signals: WechatStatus[]
}

async function rig({ keyring, ...options }: Partial<WorldOptions> & { readonly keyring?: 'file' | 'none' } = {}): Promise<Rig> {
  const fake = ilink = await startFakeIlink()
  vi.stubEnv(ILINK_BASE_ENV, fake.base)
  if (keyring !== undefined) vi.stubEnv('ONETHING_NEXT_CREDENTIALS_KEYRING', keyring)
  logLines = []
  const w = world = await buildWorld({ extensions: [wechatExtension], http: true, log: createStderrLogger('test', (line) => { logLines.push(line) }), ...options })
  const address = w.address!
  const signals: WechatStatus[] = []
  w.signals.on(WECHAT_STATUS_SIGNAL, (payload) => { signals.push(payload as WechatStatus) })
  return { w, fake, wechat: new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(wechatContract), signals }
}

async function pump(w: World, condition: () => boolean | Promise<boolean>, { tick = 250, attempts = 400 } = {}): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    w.clock.advance(tick)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function settle(ms = 120): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function loggedIn(r: Rig, settings: { enabled?: boolean; allowlist?: string[] } = { enabled: true, allowlist: ['wx-1'] }): Promise<void> {
  await r.w.settings.patch('wechat', settings)
  await r.wechat.commands.login({})
  r.fake.confirm()
  await pump(r.w, async () => (await r.wechat.queries.status({})).loggedIn)
  if (settings.enabled === true) await pump(r.w, async () => (await r.wechat.queries.status({})).polling)
}

async function wechatCards(w: World, peerId?: string): Promise<SessionCard[]> {
  return w.sessions.cards({ channel: { id: WECHAT_CHANNEL, ...(peerId === undefined ? {} : { peerId }) } })
}

async function wechatEvents(w: World): Promise<unknown[]> {
  return (await w.inbox.read()).flatMap((record) => (record.type === 'event/received' && record.data.source === 'ext:wechat' ? [record.data.payload] : []))
}

const wechatLogs = (): string[] => logLines.filter((line) => (JSON.parse(line) as { ns: string }).ns.includes('wechat'))

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(entries.map((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : Promise.resolve([path.join(dir, entry.name)]))))
  return nested.flat()
}

describe('微信扩展:登录', () => {
  it('login 答假 iLink 给的二维码内容与到期时刻;扫码确认后 loggedIn、account 是机器人账号、凭证池多两条 secret 卡片(无原文)、store 里搜不到令牌明文;logout 删掉 secret、停轮询', async () => {
    const r = await rig({ keyring: 'file' })
    await r.w.settings.patch('wechat', { enabled: true })
    expect(await r.wechat.queries.status({})).toEqual({ enabled: true, loggedIn: false, account: null, polling: false, lastError: null, allowlist: 0 })
    const started = await r.wechat.commands.login({})
    expect(started.qrcode).toBe('https://fake.weixin.test/qr/qr-1')
    expect(started.expiresAt).toBe(r.w.clock.now() + 5 * 60_000)
    await pump(r.w, () => r.fake.count('/ilink/bot/get_qrcode_status') >= 2)
    expect((await r.wechat.queries.status({})).loggedIn).toBe(false)
    r.fake.confirm()
    await pump(r.w, async () => (await r.wechat.queries.status({})).polling)
    expect(await r.wechat.queries.status({})).toEqual({ enabled: true, loggedIn: true, account: { id: 'bot-1@im.bot', name: 'owner-1' }, polling: true, lastError: null, allowlist: 0 })
    const cards = await r.w.credentials.list()
    expect(cards.map((card) => (card.kind === 'secret' ? [card.owner, card.name] : null)).sort()).toEqual([['ext:wechat', 'base_url'], ['ext:wechat', 'bot_token']])
    expect(JSON.stringify(cards)).not.toContain(FAKE_BOT_TOKEN)
    const updates = r.fake.requests.filter((request) => request.path === '/ilink/bot/getupdates')
    expect(updates[0]?.authorization).toBe(`Bearer ${FAKE_BOT_TOKEN}`)
    for (const file of await filesUnder(path.join(r.w.root, 'store'))) expect(await fs.readFile(file, 'utf8'), file).not.toContain(FAKE_BOT_TOKEN)
    expect(r.signals.some((status) => status.loggedIn && status.polling)).toBe(true)
    expect(await r.wechat.commands.logout({})).toEqual({ loggedOut: true })
    expect(await r.wechat.queries.status({})).toMatchObject({ loggedIn: false, account: null, polling: false })
    expect((await r.w.credentials.list()).filter((card) => card.kind === 'secret')).toEqual([])
    const polls = r.fake.count('/ilink/bot/getupdates')
    await settle()
    expect(r.fake.count('/ilink/bot/getupdates')).toBe(polls)
    expect(await r.wechat.commands.logout({})).toEqual({ loggedOut: false })
    expect(wechatLogs().join('\n')).not.toContain(FAKE_BOT_TOKEN)
  })

  it('二维码过期:lastError 写明要重新 login、发信号、不登录;expired 状态同样', async () => {
    const r = await rig()
    await r.wechat.commands.login({})
    r.w.clock.advance(5 * 60_000 + 1)
    await pump(r.w, async () => (await r.wechat.queries.status({})).lastError !== null)
    expect(await r.wechat.queries.status({})).toMatchObject({ loggedIn: false, lastError: '二维码过期了,重新 wechat login' })
    await r.wechat.commands.login({})
    r.fake.qrcodeStatus({ status: 'expired' })
    await pump(r.w, () => r.signals.filter((status) => status.lastError?.includes('二维码过期')).length >= 2)
    expect((await r.wechat.queries.status({})).loggedIn).toBe(false)
  })

  it('凭证池锁定时 login 拒 CREDENTIALS_LOCKED,不取二维码;status 答没登录', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-wechat-locked-'))
    const storage = new Storage({ root: path.join(root, 'store'), log: noopLogger })
    await storage.ensureLayout()
    const pool = new CredentialsPool({ storage, signals: new SignalBus(), clock: createManualClock(0), log: noopLogger, keyring: 'file' })
    await pool.setSecret('ext:wechat', 'bot_token', FAKE_BOT_TOKEN)
    await pool.close()
    await fs.rm(path.join(root, 'store', 'credentials-master.key'))
    const r = await rig({ root, keyring: 'file' })
    await expect(r.wechat.commands.login({})).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED' })
    expect(r.fake.count('/ilink/bot/get_bot_qrcode')).toBe(0)
    expect(await r.wechat.queries.status({})).toMatchObject({ loggedIn: false, polling: false })
  })
})

describe('微信扩展:收消息', () => {
  it('白名单是空的:投一条消息,收件账本没有、不建会话;日志只记条数,不记正文与发信人', async () => {
    const r = await rig()
    await loggedIn(r, { enabled: true, allowlist: [] })
    const before = r.fake.count('/ilink/bot/getupdates')
    r.fake.deliver([textMessage(1, 'wx-stranger', '陌生人的悄悄话')])
    await pump(r.w, () => r.fake.count('/ilink/bot/getupdates') >= before + 3)
    expect(await wechatEvents(r.w)).toEqual([])
    expect(await wechatCards(r.w)).toEqual([])
    const dropped = wechatLogs().map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.msg === 'wechat messages dropped')
    expect(dropped).toEqual([expect.objectContaining({ reason: 'not-allowlisted', count: 1 })])
    expect(wechatLogs().join('\n')).not.toMatch(/悄悄话|wx-stranger/)
  })

  it('白名单里的联系人发一句:先记进收件账本(去重键消息 id),再建一个渠道为微信的 chat 会话(标题「微信 · 名字」),模型的回复经 sendmessage 发回、带那条消息的 context_token;游标存下来,下一次 getupdates 带它', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(7, 'wx-1', '你好')])
    await pump(r.w, () => r.fake.sent.length >= 1)
    expect(await wechatEvents(r.w)).toEqual([{ from: 'wx-1', name: '小王', text: '你好', messageId: '7' }])
    const cards = await wechatCards(r.w)
    expect(cards.map((card) => [card.kind, card.title, card.channel])).toEqual([['chat', '微信 · 小王', { id: 'wechat', peer: { kind: 'user', id: 'wx-1', name: '小王' } }]])
    expect(r.fake.sent).toEqual([{ to: 'wx-1', contextToken: 'ctx-7', text: 'echo(1): 你好' }])
    const record = (await r.w.inbox.read()).find((entry) => entry.type === 'event/received')
    expect(record?.type === 'event/received' ? record.data.dedupeKey : null).toBe('7')
    await pump(r.w, () => r.fake.requests.some((request) => request.path === '/ilink/bot/getupdates' && request.body?.get_updates_buf === 'buf-1'))
    expect(wechatLogs().join('\n')).not.toMatch(/你好|ctx-7|echo/)
  })

  it('每人每分钟超过 10 条:多出的丢掉、不进收件账本,日志记条数;过了一分钟又收', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver(Array.from({ length: 12 }, (_, i) => textMessage(100 + i, 'wx-1', `第 ${i} 条`)))
    await pump(r.w, async () => (await wechatEvents(r.w)).length >= 10, { tick: 0 })
    await settle()
    expect(await wechatEvents(r.w)).toHaveLength(10)
    const limited = wechatLogs().map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.reason === 'rate-limited')
    expect(limited).toEqual([expect.objectContaining({ count: 2 })])
    r.w.clock.advance(60_001)
    r.fake.deliver([textMessage(200, 'wx-1', '一分钟之后')])
    await pump(r.w, async () => (await wechatEvents(r.w)).length >= 11, { tick: 0 })
  })

  it('「新会话」给这位联系人另开一个会话、回「已开新会话」,之后的消息进新会话;旧的留着;/new 同样', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(1, 'wx-1', '第一句')])
    await pump(r.w, () => r.fake.sent.length >= 1)
    const [first] = await wechatCards(r.w, 'wx-1')
    r.w.clock.advance(1_000)
    r.fake.deliver([textMessage(2, 'wx-1', '新会话')])
    await pump(r.w, () => r.fake.sent.length >= 2)
    expect(r.fake.sent[1]).toEqual({ to: 'wx-1', contextToken: 'ctx-2', text: '已开新会话' })
    r.w.clock.advance(1_000)
    r.fake.deliver([textMessage(3, 'wx-1', '第二个会话的话')])
    await pump(r.w, () => r.fake.sent.length >= 3)
    expect(r.fake.sent[2]).toEqual({ to: 'wx-1', contextToken: 'ctx-3', text: 'echo(1): 第二个会话的话' })
    const cards = await wechatCards(r.w, 'wx-1')
    expect(cards).toHaveLength(2)
    const second = cards.find((card) => card.id !== first.id)!
    expect((await r.w.sessions.fold(second.id)).messages.filter((m) => m.role === 'user').map((m) => (m.role === 'user' ? m.content : null))).toEqual(['第二个会话的话'])
    expect((await r.w.sessions.fold(first.id)).messages.filter((m) => m.role === 'user')).toHaveLength(1)
    r.w.clock.advance(1_000)
    r.fake.deliver([textMessage(4, 'wx-1', '/new')])
    await pump(r.w, async () => (await wechatCards(r.w, 'wx-1')).length === 3)
  })

  it('当前会话是这位联系人最新建的、没归档没删的那个:归档最新的,下一句进前一个;都归档了就另建', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(1, 'wx-1', '一')])
    await pump(r.w, () => r.fake.sent.length >= 1)
    r.w.clock.advance(1_000)
    r.fake.deliver([textMessage(2, 'wx-1', '新会话')])
    await pump(r.w, async () => (await wechatCards(r.w, 'wx-1')).length === 2)
    const sorted = (await wechatCards(r.w, 'wx-1')).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    await (await r.w.sessions.open(sorted[1].id)).appendMeta({ type: 'session/archived', data: { archived: true } })
    r.w.clock.advance(1_000)
    r.fake.deliver([textMessage(3, 'wx-1', '回到旧的')])
    await pump(r.w, async () => (await r.w.sessions.fold(sorted[0].id)).messages.filter((m) => m.role === 'user').length === 2)
    await (await r.w.sessions.open(sorted[0].id)).appendMeta({ type: 'session/deleted', data: {} })
    r.w.clock.advance(1_000)
    r.fake.deliver([textMessage(4, 'wx-1', '都没了')])
    await pump(r.w, async () => (await wechatCards(r.w, 'wx-1')).length === 2)
    const fresh = (await wechatCards(r.w, 'wx-1')).find((card) => card.id !== sorted[0].id && card.id !== sorted[1].id)
    expect(fresh).toBeDefined()
  })

  it('同一条消息又被 getupdates 交回来(游标没来得及存):收件账本按消息 id 去重,会话里不多一句', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(5, 'wx-1', '只算一次')])
    await pump(r.w, () => r.fake.sent.length >= 1)
    r.fake.deliver([textMessage(5, 'wx-1', '只算一次')])
    const before = r.fake.count('/ilink/bot/getupdates')
    await pump(r.w, () => r.fake.count('/ilink/bot/getupdates') >= before + 3)
    await settle()
    expect(await wechatEvents(r.w)).toHaveLength(1)
    const [card] = await wechatCards(r.w, 'wx-1')
    expect((await r.w.sessions.fold(card.id)).messages.filter((m) => m.role === 'user')).toHaveLength(1)
    expect(r.fake.sent).toHaveLength(1)
  })

  it('崩溃恢复:收件账本里记下了、还没进会话的微信消息,重开后激活时补进会话(按处理到的收件 seq),不重复', async () => {
    const r = await rig()
    await r.w.settings.patch('wechat', { allowlist: ['wx-1'] })
    await r.w.inbox.receive('ext:wechat', 'message', { from: 'wx-1', name: '小王', text: '断电前收到的', messageId: '9' }, { dedupeKey: '9' })
    expect(await wechatCards(r.w)).toEqual([])
    const reopened = world = await r.w.reopen()
    await pump(reopened, async () => (await wechatCards(reopened, 'wx-1')).length === 1)
    const [card] = await wechatCards(reopened, 'wx-1')
    expect((await reopened.sessions.fold(card.id)).messages.filter((m) => m.role === 'user').map((m) => (m.role === 'user' ? m.content : null))).toEqual(['断电前收到的'])
    const again = world = await reopened.reopen()
    await settle()
    expect((await again.sessions.fold(card.id)).messages.filter((m) => m.role === 'user')).toHaveLength(1)
  })

  it('iLink 答 -14:停轮询、lastError 写明要重新登录、发信号;不再 getupdates', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.stale()
    await pump(r.w, async () => !(await r.wechat.queries.status({})).polling)
    expect(await r.wechat.queries.status({})).toMatchObject({ loggedIn: true, polling: false, lastError: '微信登录过期了(iLink 答 -14),收消息已停;重新 wechat login' })
    expect(r.signals.at(-1)).toMatchObject({ polling: false, lastError: expect.stringContaining('-14') })
    const polls = r.fake.count('/ilink/bot/getupdates')
    await settle()
    expect(r.fake.count('/ilink/bot/getupdates')).toBe(polls)
  })

  it('设置关掉就停轮询、不再 getupdates;再打开又起', async () => {
    const r = await rig()
    await loggedIn(r)
    await r.w.settings.patch('wechat', { enabled: false })
    await pump(r.w, async () => !(await r.wechat.queries.status({})).polling)
    const polls = r.fake.count('/ilink/bot/getupdates')
    await settle()
    expect(r.fake.count('/ilink/bot/getupdates')).toBe(polls)
    await r.w.settings.patch('wechat', { enabled: true })
    await pump(r.w, () => r.fake.count('/ilink/bot/getupdates') > polls + 1)
    expect((await r.wechat.queries.status({})).polling).toBe(true)
  })
})

describe('微信扩展:发回复', () => {
  it('每一轮收场都把模型的回复发回对方,包括桌面上打字触发的那一轮;桌面打的那句不发;这一轮失败就发「这一轮没成:<原因>」', async () => {
    const r = await rig()
    await loggedIn(r)
    r.w.fake.script([{ parts: [{ kind: 'text', text: '微信那轮的回答' }] }, { parts: [{ kind: 'text', text: '桌面那轮的回答' }] }, { fail: { name: 'ProviderHttpError', message: '服务商答 503。稍后再试' } }])
    r.fake.deliver([textMessage(1, 'wx-1', '微信里问的')])
    await pump(r.w, () => r.fake.sent.length >= 1)
    const [card] = await wechatCards(r.w, 'wx-1')
    const session = await r.w.sessions.open(card.id)
    await session.send({ text: '桌面上打的' })
    await pump(r.w, () => r.fake.sent.length >= 2)
    await session.send({ text: '再问一句' })
    await pump(r.w, () => r.fake.sent.length >= 3)
    expect(r.fake.sent.map((entry) => [entry.contextToken, entry.text])).toEqual([['ctx-1', '微信那轮的回答'], ['ctx-1', '桌面那轮的回答'], ['ctx-1', '这一轮没成:服务商答 503']])
    expect(r.fake.sent.some((entry) => entry.text.includes('桌面上打的'))).toBe(false)
  })

  it('回复超过 2000 字分段发、段间至少 1 秒;ret -2 按 3 秒 × 次数退避,第 4 次还是 -2 就放弃这一段并记 lastError,不重放', async () => {
    const r = await rig()
    await loggedIn(r)
    const long = `${'甲'.repeat(1990)}\n${'乙'.repeat(1990)}\n${'丙'.repeat(100)}`
    r.w.fake.script([{ parts: [{ kind: 'text', text: long }] }])
    r.fake.sendRets([-2, -2])
    r.fake.deliver([textMessage(1, 'wx-1', '说长一点')])
    await pump(r.w, () => r.fake.count('/ilink/bot/sendmessage') >= 1)
    await settle(60)
    r.w.clock.advance(2_900)
    await settle(60)
    expect(r.fake.count('/ilink/bot/sendmessage')).toBe(1)
    await pump(r.w, () => r.fake.count('/ilink/bot/sendmessage') >= 2, { tick: 100 })
    await settle(60)
    r.w.clock.advance(5_800)
    await settle(60)
    expect(r.fake.count('/ilink/bot/sendmessage')).toBe(2)
    await pump(r.w, () => r.fake.sent.length >= 1, { tick: 100 })
    await settle(60)
    r.w.clock.advance(900)
    await settle(60)
    expect(r.fake.count('/ilink/bot/sendmessage')).toBe(3)
    await pump(r.w, () => r.fake.sent.length >= 3, { tick: 100 })
    expect(r.fake.sent.map((entry) => entry.text)).toEqual([`${'甲'.repeat(1990)}\n`, `${'乙'.repeat(1990)}\n`, '丙'.repeat(100)])
    expect(r.fake.sent.map((entry) => entry.text).join('')).toBe(long)
    r.w.fake.script([{ parts: [{ kind: 'text', text: '被限流的回复' }] }])
    r.fake.sendRets([-2, -2, -2, -2])
    r.fake.deliver([textMessage(2, 'wx-1', '再来')])
    await pump(r.w, async () => (await r.wechat.queries.status({})).lastError !== null)
    expect((await r.wechat.queries.status({})).lastError).toBe('回复的第 1/1 段没发出去:sendmessage 答 ret=-2')
    expect(r.fake.count('/ilink/bot/sendmessage')).toBe(5 + 4)
    await settle()
    expect(r.fake.sent).toHaveLength(3)
  })

  it('拿不到对方的 context_token:不发、lastError 写清', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(1, 'wx-1', '没带令牌', { context_token: '' })])
    await pump(r.w, async () => (await r.wechat.queries.status({})).lastError !== null)
    expect((await r.wechat.queries.status({})).lastError).toBe('没有对方最近一条消息给的 context_token,这一轮的回复没发出去')
    expect(r.fake.count('/ilink/bot/sendmessage')).toBe(0)
  })
})

describe('微信扩展:假 iLink 改道', () => {
  it('ONETHING_NEXT_WECHAT_ILINK_BASE 不是 http://127.0.0.1:<端口> 时记一行 warn 并忽略(没登录、没开就零请求)', async () => {
    vi.stubEnv(ILINK_BASE_ENV, 'https://ilink.example.test')
    logLines = []
    world = await buildWorld({ extensions: [wechatExtension], log: createStderrLogger('test', (line) => { logLines.push(line) }) })
    const warned = wechatLogs().map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.msg === 'wechat ilink base override is not loopback, ignored')
    expect(warned).toEqual([expect.objectContaining({ level: 'warn', env: ILINK_BASE_ENV })])
  })
})

describe('微信扩展:不带本机工具', () => {
  it('微信会话走 agent 的 channel 那一格:没有任何本机工具,只有 project_send,哪怕用户给 chat 换了一只挑 local 集合的 agent;同一台后端里普通 chat 会话照样有 bash / read / write', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-wechat-agent-'))
    const agents = path.join(root, 'store', 'ext', 'agent', 'truth')
    await fs.mkdir(agents, { recursive: true })
    await fs.writeFile(path.join(agents, 'tooly.md'), '---\nname: tooly\nkind: chat\ntools: local\n---\n你什么都能干。\n')
    const r = await rig({ root, extensions: [agentExtension, threadsExtension, wechatExtension] })
    await r.w.settings.patch('agent', { active: { chat: 'tooly', coding: null, project: null, thread: null, channel: null } })
    await loggedIn(r)
    r.fake.deliver([textMessage(1, 'wx-1', '帮我 ls 一下')])
    await pump(r.w, () => r.fake.sent.length >= 1)
    const [card] = await wechatCards(r.w, 'wx-1')
    const environment = await r.w.sessions.environment(card.id)
    expect(environment).toMatchObject({ channel: { id: 'wechat' }, tools: ['project_send'] })
    expect(environment).not.toHaveProperty('noTools')
    expect(r.w.fake.requests.at(-1)?.tools.map((tool) => tool.name)).toEqual(['project_send'])
    const plain = await r.w.sessions.create({ title: '普通聊天' })
    expect(plain.environment().tools).toEqual(['bash', 'read', 'write'])
  })
})
