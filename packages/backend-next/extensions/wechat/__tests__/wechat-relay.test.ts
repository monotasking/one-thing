import { promises as fs, realpathSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import type { Session } from '@onething/backend-next/session'
import { agentExtension } from '../../agent/agent-extension.js'
import { threadsExtension } from '../../threads/threads-extension.js'
import { ASK_HANDLED_REPLY, whichPrompt } from '../wechat-approvals.js'
import { HELD_REPLY } from '../wechat-conversations.js'
import { wechatExtension } from '../wechat-extension.js'
import { outboxFileOf, type OutboxQueueFile } from '../wechat-outbox.js'
import { FAKE_OWNER_ID, aesKeyHexOf, textMessage, type FakeIlinkSent } from './wechat-fake-ilink.js'
import { answerOnWechat, disposeRig, keep, loggedIn, pump, rig, settle, wechatCards, wechatEvents, wechatLogs, type Rig } from './wechat-rig.js'

afterEach(async () => {
  probe.timeouts.clear()
  await disposeRig()
})

const probe = { timeouts: new Set<string>() }
const SCENARIO_TIMEOUT_MS = 30_000

const probeExtension = defineExtension({
  manifest: { id: 'wechat-probe', name: '微信探针', version: '0.0.0', description: '测试用:交出自己的 api(推通知、试着答授权);登记过的会话里授权只等 60 秒。' },
  activate(api) {
    api.stages.transform('turnSetup', (setup) => (probe.timeouts.has(setup.sessionId) ? { askPolicy: { wait: 60_000, unanswered: 'reject' as const } } : {}))
    return { api }
  },
})

const ONE_PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const writeCall = (file: string, content: string): string => `!tool write ${JSON.stringify({ path: file, content })}`
const writeTitle = (r: Rig, file: string): string => `write ${path.join(realpathSync(r.w.workdir), file)}`

async function relayRig(): Promise<Rig> {
  const r = await rig({ keyring: 'file', extensions: [agentExtension, threadsExtension, probeExtension, wechatExtension] })
  await loggedIn(r, { enabled: true, allowlist: ['wx-1', 'wx-2'] })
  return r
}

const probeApi = (r: Rig): ExtensionApi => (r.w.host.exportsOf('wechat-probe') as { api: ExtensionApi }).api
const texts = (r: Rig, to = 'wx-1'): string[] => r.fake.sent.filter((entry) => entry.to === to).map((entry) => entry.text)
const media = (r: Rig, to = 'wx-1'): FakeIlinkSent[] => r.fake.sent.filter((entry) => entry.to === to && entry.media !== undefined)

function say(r: Rig, id: number, text: string, from = 'wx-1'): void {
  r.fake.deliver([textMessage(id, from, text)])
}

async function sentText(r: Rig, text: string, to = 'wx-1'): Promise<void> {
  await pump(r.w, () => texts(r, to).includes(text))
}

async function channelOf(r: Rig, peerId = 'wx-1'): Promise<{ readonly id: string; readonly messageId: string }> {
  const [card] = await wechatCards(r.w, peerId)
  const user = (await r.w.sessions.fold(card.id)).messages.find((m) => m.role === 'user')
  return { id: card.id, messageId: user?.id ?? '' }
}

async function workFor(r: Rig, channel: { readonly id: string; readonly messageId: string }, title: string, text: string): Promise<Session> {
  const session = await r.w.sessions.create({ kind: 'coding', workdir: r.w.workdir, title })
  await session.send({ text, source: 'ext:test', origin: { sessionId: channel.id, messageId: channel.messageId } })
  return session
}

const answered = (records: readonly SealedSessionRecord[]) => records.flatMap((record) => (record.type === 'permission/answered' ? [{ decision: record.data.decision, by: record.data.by }] : []))
const userTexts = async (r: Rig, sessionId: string): Promise<unknown[]> => (await r.w.sessions.fold(sessionId)).messages.flatMap((m) => (m.role === 'user' ? [m.content] : []))
const requestOf = async (session: Session): Promise<string> => {
  const asked = (await session.records()).find((record) => record.type === 'permission/asked')
  return asked?.type === 'permission/asked' ? asked.data.requestId : ''
}

async function started(r: Rig): Promise<{ readonly id: string; readonly messageId: string }> {
  say(r, 1, '你好')
  await sentText(r, 'echo(1): 你好')
  return channelOf(r)
}

describe('微信扩展:会话互相叫醒到了上限', () => {
  it('话停在微信会话里:微信收到一句提示,没有起轮', async () => {
    const r = await relayRig()
    const channel = await started(r)
    const session = await r.w.sessions.open(channel.id)
    const before = (await session.records()).filter((record) => record.type === 'run/start').length
    expect(await session.relay({ text: '又做完一棒', source: 'session:elsewhere' }, 11)).toMatchObject({ held: true })
    await sentText(r, HELD_REPLY)
    expect((await session.records()).filter((record) => record.type === 'run/start')).toHaveLength(before)
  }, SCENARIO_TIMEOUT_MS)
})

describe('微信扩展:把通知发出去', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('别处替微信会话干活:授权提示由结构化字段拼成人话;回 1 允许(记 by ext:wechat)、回执「已允许」,这句不进会话、只在收件账本里;那边的回复与别的通知都不自动发回微信', async () => {
    const r = await relayRig()
    const channel = await started(r)
    const work = await workFor(r, channel, '修登录', writeCall('../a.txt', 'A'))
    const prompt = `【修登录】要写文件:${writeTitle(r, '../a.txt')}。回 1 允许,回 2 拒绝`
    await sentText(r, prompt)
    say(r, 2, '1')
    await sentText(r, '已允许')
    await work.idle()
    expect(answered(await work.records())).toEqual([{ decision: 'allow', by: 'ext:wechat' }])
    expect(await fs.readFile(path.join(r.w.root, 'a.txt'), 'utf8')).toBe('A')
    expect(await userTexts(r, channel.id)).toEqual(['你好'])
    expect(await wechatEvents(r.w)).toContainEqual(expect.objectContaining({ from: 'wx-1', text: '1', messageId: '2' }))
    await probeApi(r).sessions.notify(channel.id, { kind: 'status', text: '**T1** 卡住了' })
    await settle()
    expect(texts(r)).toEqual(['echo(1): 你好', prompt, '已允许'])
    expect(wechatLogs(r.logs).join('\n')).not.toMatch(/a\.txt|卡住了|已允许|ctx-/)
  })

  it('写 #微信 带 from:先发说明,再按 CDN 流程发附件 —— png 按图片、别的按文件;假 iLink 解开的字节与原文件相同,消息里带的是那次上传得到的下载参数与钥匙;只发给这个会话的对方', async () => {
    const r = await relayRig()
    const channel = await started(r)
    const shot = path.join(r.w.workdir, 'shot.png')
    const reportPath = path.join(r.w.workdir, 'report.txt')
    await fs.writeFile(shot, ONE_PIXEL_PNG)
    const report = Buffer.from('第一行\n第二行\n'.repeat(50), 'utf8')
    await fs.writeFile(reportPath, report)
    say(r, 2, [`!tool write ${JSON.stringify({ path: '#微信', from: shot, content: '做好的截图' })}`, `!tool write ${JSON.stringify({ path: '#微信', from: reportPath })}`].join('\n'))
    await pump(r.w, () => media(r).length >= 2)
    const [image, file] = media(r)
    const [imageUpload, fileUpload] = r.fake.uploads
    expect(imageUpload).toMatchObject({ mediaType: 1, to: 'wx-1', rawSize: ONE_PIXEL_PNG.length })
    expect(imageUpload.plain.equals(ONE_PIXEL_PNG)).toBe(true)
    expect(image.media).toMatchObject({ kind: 'image', downloadParam: imageUpload.downloadParam, encryptType: 1, midSize: imageUpload.cipherBytes })
    expect(aesKeyHexOf(image.media!.aesKey)).toBe(imageUpload.aesKeyHex)
    expect(fileUpload).toMatchObject({ mediaType: 3, to: 'wx-1', rawSize: report.length })
    expect(fileUpload.plain.equals(report)).toBe(true)
    expect(file.media).toMatchObject({ kind: 'file', downloadParam: fileUpload.downloadParam, name: 'report.txt', len: String(report.length) })
    expect(aesKeyHexOf(file.media!.aesKey)).toBe(fileUpload.aesKeyHex)
    const sent = r.fake.sent.map((entry) => entry.media?.kind ?? entry.text)
    expect(sent.indexOf('做好的截图')).toBe(sent.indexOf('image') - 1)
    expect(sent.indexOf('report.txt')).toBe(sent.indexOf('file') - 1)
    expect(r.fake.sent.every((entry) => entry.to === 'wx-1')).toBe(true)
    expect((await r.w.sessions.open(channel.id).then((session) => session.records())).some((record) => record.type === 'permission/asked')).toBe(false)
    expect(wechatLogs(r.logs).join('\n')).not.toMatch(/第一行|shot\.png|做好的截图/)
  })

  it('附件到发的时候超过 20MB(在待发里时文件变大了):说明照发,附件不传、丢掉这一条并在 lastError 写清,后面的照发', async () => {
    const r = await relayRig()
    await started(r)
    const big = path.join(r.w.workdir, 'big.bin')
    await fs.writeFile(big, Buffer.alloc(1_024, 1))
    r.fake.holdSends(503)
    say(r, 2, [`!tool write ${JSON.stringify({ path: '#微信', from: big })}`, '!tool read {"path":"#0","offset":1,"limit":1}'].join('\n'))
    await pump(r.w, async () => (await r.wechat.queries.status({})).lastError?.includes('自动重发') === true)
    await fs.truncate(big, 20 * 1024 * 1024 + 1)
    r.fake.holdSends(null)
    await pump(r.w, async () => (await r.wechat.queries.status({})).lastError?.startsWith('文件「big.bin」') === true, { tick: 1_000 })
    expect((await r.wechat.queries.status({})).lastError).toBe(`文件「big.bin」没发出去:big.bin 有 ${20 * 1024 * 1024 + 1} 字节,超过上限 ${20 * 1024 * 1024} 字节`)
    expect(texts(r)).toContain('big.bin')
    expect(r.fake.count('/ilink/bot/getuploadurl')).toBe(0)
    expect(media(r)).toEqual([])
    say(r, 3, '后面的话')
    await sentText(r, 'echo(3): 后面的话')
  })
})

describe('微信扩展:在微信里批授权', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('几条同时在等:后来的提示带编号;只回一个数字不猜、回一句列出在等的几条;回「n 2」拒绝那一条、「n 1」允许那一条;再答已答过的编号 = 这条授权已经处理过了', async () => {
    const r = await relayRig()
    const channel = await started(r)
    const first = await workFor(r, channel, '甲', writeCall('../a.txt', 'A'))
    await sentText(r, `【甲】要写文件:${writeTitle(r, '../a.txt')}。回 1 允许,回 2 拒绝`)
    const second = await workFor(r, channel, '乙', writeCall('../b.txt', 'B'))
    await sentText(r, `#2 【乙】要写文件:${writeTitle(r, '../b.txt')}。回「2 1」允许,回「2 2」拒绝`)
    say(r, 2, '1')
    const waiting = [
      { n: 1, sessionId: first.id, requestId: await requestOf(first), source: '甲', what: '写文件', title: writeTitle(r, '../a.txt'), closed: false, acknowledged: false },
      { n: 2, sessionId: second.id, requestId: await requestOf(second), source: '乙', what: '写文件', title: writeTitle(r, '../b.txt'), closed: false, acknowledged: false },
    ]
    await sentText(r, whichPrompt(waiting))
    expect(answered(await first.records())).toEqual([])
    say(r, 3, '2 2')
    await sentText(r, '已拒绝')
    say(r, 4, '#1 1')
    await sentText(r, '已允许')
    await pump(r.w, async () => answered(await first.records()).length === 1 && answered(await second.records()).length === 1)
    expect(answered(await first.records())).toEqual([{ decision: 'allow', by: 'ext:wechat' }])
    expect(answered(await second.records())).toEqual([{ decision: 'deny', by: 'ext:wechat' }])
    say(r, 5, '2 1')
    await sentText(r, ASK_HANDLED_REPLY)
    expect(await userTexts(r, channel.id)).toEqual(['你好'])
  })

  it('那条在别处答了、超时了或那一轮中止了:回数字答「这条授权已经处理过了」,不改那条的结果;回过一次之后再回数字就是普通聊天', async () => {
    const r = await relayRig()
    const channel = await started(r)
    const elsewhere = await workFor(r, channel, '别处答', writeCall('../c.txt', 'C'))
    await sentText(r, `【别处答】要写文件:${writeTitle(r, '../c.txt')}。回 1 允许,回 2 拒绝`)
    expect(elsewhere.respondPermission(await requestOf(elsewhere), 'deny')).toBe(true)
    await pump(r.w, async () => answered(await elsewhere.records()).length === 1)
    say(r, 2, '1')
    await pump(r.w, () => texts(r).filter((text) => text === ASK_HANDLED_REPLY).length === 1)
    expect(answered(await elsewhere.records())).toEqual([{ decision: 'deny', by: 'user' }])
    const aborted = await workFor(r, channel, '中止', writeCall('../d.txt', 'D'))
    await sentText(r, `【中止】要写文件:${writeTitle(r, '../d.txt')}。回 1 允许,回 2 拒绝`)
    aborted.abort()
    await pump(r.w, async () => answered(await aborted.records()).length === 1)
    say(r, 3, '1')
    await pump(r.w, () => texts(r).filter((text) => text === ASK_HANDLED_REPLY).length === 2)
    const limited = await r.w.sessions.create({ kind: 'coding', workdir: r.w.workdir, title: '超时' })
    probe.timeouts.add(limited.id)
    await limited.send({ text: writeCall('../e.txt', 'E'), source: 'ext:test', origin: { sessionId: channel.id, messageId: channel.messageId } })
    await sentText(r, `【超时】要写文件:${writeTitle(r, '../e.txt')}。回 1 允许,回 2 拒绝`)
    r.w.clock.advance(60_001)
    await pump(r.w, async () => answered(await limited.records()).length === 1, { tick: 0 })
    expect(answered(await aborted.records())).toEqual([{ decision: 'deny', by: 'aborted' }])
    expect(answered(await limited.records())).toEqual([{ decision: 'deny', by: 'timeout' }])
    say(r, 4, '2')
    await pump(r.w, () => texts(r).filter((text) => text === ASK_HANDLED_REPLY).length === 3)
    say(r, 5, '1')
    await pump(r.w, async () => (await userTexts(r, channel.id)).includes('1'))
    expect(await userTexts(r, channel.id)).toEqual(['你好', '1'])
  })

  it('别人的会话被拒:wx-1 的授权只认 wx-1 回;wx-2 回 1 是 wx-2 自己会话里的一句话,那条照旧在等;不声明这个渠道的扩展经 api 答它被核心的渠道门拒;wx-1 回 1 才放行', async () => {
    const r = await relayRig()
    const channel = await started(r)
    const work = await workFor(r, channel, '只认本人', writeCall('../f.txt', 'F'))
    await sentText(r, `【只认本人】要写文件:${writeTitle(r, '../f.txt')}。回 1 允许,回 2 拒绝`)
    say(r, 2, '1', 'wx-2')
    await sentText(r, 'echo(1): 1', 'wx-2')
    expect((await work.status()).pendingPermissions).toBe(1)
    const requestId = await requestOf(work)
    await expect(probeApi(r).sessions.respondPermission(work.id, requestId, 'allow')).rejects.toMatchObject({ name: 'ExtensionApiError' })
    expect(answered(await work.records())).toEqual([])
    say(r, 3, '1')
    await sentText(r, '已允许')
    await pump(r.w, async () => answered(await work.records()).length === 1)
    expect(answered(await work.records())).toEqual([{ decision: 'allow', by: 'ext:wechat' }])
    expect(texts(r, 'wx-2')).toEqual(['echo(1): 1'])
  })
})

describe('微信扩展:发送落账(端到端)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('发不出去时回复留在这位联系人的待发队列文件里(扩展自己的 truth 存储,不进会话账本);重启后先补发没发完的,再接着收新消息;同一条只发一次', async () => {
    const r = await relayRig()
    r.fake.holdSends(503)
    say(r, 1, '断网前')
    await pump(r.w, async () => (await r.wechat.queries.status({})).lastError?.includes('自动重发') === true)
    const file = path.join(r.w.root, 'store', 'ext', 'wechat', 'truth', outboxFileOf('wx-1'))
    const queued = JSON.parse(await fs.readFile(file, 'utf8')) as OutboxQueueFile
    expect(queued).toMatchObject({ peerId: 'wx-1', pending: [{ kind: 'text', text: 'echo(1): 断网前', done: 0 }] })
    const [card] = await wechatCards(r.w, 'wx-1')
    expect((await (await r.w.sessions.open(card.id)).records()).some((record) => record.type.startsWith('ext/wechat'))).toBe(false)
    const reopened = keep(await r.w.reopen())
    answerOnWechat(reopened)
    const back = { ...r, w: reopened }
    r.fake.holdSends(null)
    say(back, 2, '重启后')
    await pump(reopened, () => texts(back).length >= 2)
    await settle()
    expect(texts(back)).toEqual(['echo(1): 断网前', 'echo(2): 重启后'])
    await pump(reopened, async () => (JSON.parse(await fs.readFile(file, 'utf8')) as OutboxQueueFile).pending.length === 0)
    expect((JSON.parse(await fs.readFile(file, 'utf8')) as OutboxQueueFile).sent).toHaveLength(2)
  })
})

describe('微信扩展:重启前后没发完的', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('还在待发里的授权提示:那条请求随停机收场了(那一轮被中止),重启后提示不再发,再回数字答「这条授权已经处理过了」;微信会话自己那一轮被中止也不自动发任何话', async () => {
    const r = await relayRig()
    const channel = await started(r)
    r.fake.holdSends(503)
    const work = await workFor(r, channel, '断电', writeCall('../g.txt', 'G'))
    await pump(r.w, async () => (await work.status()).pendingPermissions === 1 && (await r.wechat.queries.status({})).lastError?.includes('自动重发') === true)
    say(r, 2, '!hang')
    await pump(r.w, async () => (await r.w.sessions.status(channel.id)).running)
    const reopened = keep(await r.w.reopen())
    answerOnWechat(reopened)
    const back = { ...r, w: reopened }
    r.fake.holdSends(null)
    await pump(reopened, async () => answered(await (await reopened.sessions.open(work.id)).records()).length === 1)
    await settle()
    expect(answered(await (await reopened.sessions.open(work.id)).records())).toEqual([{ decision: 'deny', by: 'aborted' }])
    say(back, 3, '1')
    await pump(reopened, () => texts(back).includes(ASK_HANDLED_REPLY))
    expect(texts(back).some((text) => text.includes('要写文件'))).toBe(false)
    expect(texts(back).filter((text) => text !== ASK_HANDLED_REPLY)).toEqual(['echo(1): 你好'])
    expect(await userTexts(back, channel.id)).toEqual(['你好', '!hang'])
  })
})

describe('微信扩展:扫码的人与群聊', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('登录确认后扫码人的 iLink 用户 id 自动进白名单(已在就不动),status 里看得到;他发的消息不用手动加就收;再扫一次码名单不重复', async () => {
    const r = await rig()
    await loggedIn(r, { enabled: true, allowlist: ['wx-1'] })
    expect(r.w.settings.get('wechat')).toMatchObject({ allowlist: ['wx-1', FAKE_OWNER_ID] })
    expect(await r.wechat.queries.status({})).toMatchObject({ allowlist: 2, account: { name: FAKE_OWNER_ID } })
    say(r, 1, '我是扫码的', FAKE_OWNER_ID)
    await pump(r.w, () => r.fake.sent.some((entry) => entry.to === FAKE_OWNER_ID))
    expect(r.fake.sent.filter((entry) => entry.to === FAKE_OWNER_ID).map((entry) => entry.text)).toEqual(['echo(1): 我是扫码的'])
    const pollingStarts = (): number => wechatLogs(r.logs).filter((line) => (JSON.parse(line) as { msg: string }).msg === 'wechat polling started').length
    expect(pollingStarts()).toBe(1)
    await r.wechat.commands.login({})
    await pump(r.w, () => pollingStarts() === 2)
    expect(r.w.settings.get('wechat')).toMatchObject({ allowlist: ['wx-1', FAKE_OWNER_ID] })
  })

  it('群聊:白名单里的人在群里发的(带 group_id)一律丢掉,不进收件账本、不建会话,日志只记条数', async () => {
    const r = await rig()
    await loggedIn(r)
    const before = r.fake.count('/ilink/bot/getupdates')
    r.fake.deliver([textMessage(1, 'wx-1', '群里的悄悄话', { group_id: 'g-1' }), textMessage(2, 'wx-1', '群里的第二句', { group_id: 'g-1' })])
    await pump(r.w, () => r.fake.count('/ilink/bot/getupdates') >= before + 3)
    expect(await wechatEvents(r.w)).toEqual([])
    expect(await wechatCards(r.w)).toEqual([])
    const dropped = wechatLogs(r.logs).map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.reason === 'group-chat')
    expect(dropped).toEqual([expect.objectContaining({ msg: 'wechat messages dropped', count: 2 })])
    expect(wechatLogs(r.logs).join('\n')).not.toMatch(/悄悄话|g-1/)
  })
})

describe('微信扩展:IM 让 agent 干活(一条龙)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('微信会话开线程:线程没有工作目录,写文件先在微信里批;线程 write #项目 就在微信会话里开一轮,模型 write #微信 把话发回;线程 exit 后进程表里是结束', async () => {
    const r = await relayRig()
    const target = path.join(r.w.workdir, 'wx.txt')
    const instructions = [writeCall(target, '微信里要的文件'), `!tool write ${JSON.stringify({ path: '#项目', content: '写好了' })}`, '!tool exit {"ok":true,"summary":"写好了。"}'].join('\n')
    say(r, 1, `!tool thread_open ${JSON.stringify({ title: '微信线程', instructions })}`)
    await pump(r.w, () => texts(r).some((text) => text.startsWith('【微信线程】要写文件:write ') && text.endsWith('。回 1 允许,回 2 拒绝')))
    say(r, 2, '1')
    await sentText(r, '已允许')
    await pump(r.w, () => texts(r).some((text) => text.startsWith('echo(2): ') && text.includes('写好了')))
    expect(await fs.readFile(target, 'utf8')).toBe('微信里要的文件')
    const [card] = await wechatCards(r.w, 'wx-1')
    const [thread] = await r.w.sessions.children(card.id)
    await pump(r.w, async () => (await r.w.sessions.fold(thread.id)).meta.exit !== undefined)
    const meta = (await r.w.sessions.fold(thread.id)).meta
    expect((await r.w.sessions.task(thread.id)).settings.workdir).toBeNull()
    expect(meta.exit).toMatchObject({ ok: true, summary: '写好了。', by: 'agent' })
    expect(answered(await (await r.w.sessions.open(thread.id)).records())).toEqual([{ decision: 'allow', by: 'ext:wechat' }])
    const sent = texts(r)
    expect(new Set(sent).size).toBe(sent.length)
  })
})
