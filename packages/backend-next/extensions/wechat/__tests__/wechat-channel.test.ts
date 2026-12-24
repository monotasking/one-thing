import { afterEach, describe, expect, it } from 'vitest'
import { WECHAT_TYPING_REPEAT_MS, WECHAT_TYPING_RETRY_MS } from '../wechat-typing.js'
import { FAKE_OWNER_ID, textMessage } from './wechat-fake-ilink.js'
import { disposeRig, loggedIn, pump, rig, settle, wechatCards, type Rig } from './wechat-rig.js'

afterEach(disposeRig)

const SCENARIO = { timeout: 30_000 }
const writeWechat = (content: string): string => `!tool write ${JSON.stringify({ path: '#微信', content })}\n!tool nothing {}`

async function results(r: Rig, sessionId: string): Promise<string> {
  return JSON.stringify((await r.w.sessions.readLedger(sessionId)).filter((record) => record.type === 'toolCall/result'))
}

async function hangingChat(r: Rig): Promise<string> {
  r.fake.deliver([textMessage(1, 'wx-1', '!hang')])
  await pump(r.w, async () => {
    const [card] = await wechatCards(r.w, 'wx-1')
    return card !== undefined && (await r.w.sessions.status(card.id)).running
  })
  return (await wechatCards(r.w, 'wx-1'))[0].id
}

describe('微信:正在输入', SCENARIO, () => {
  it('会话在跑就显示,每 5 秒续一次,停下就取消;不多发一条消息', async () => {
    const r = await rig()
    await loggedIn(r)
    const id = await hangingChat(r)
    await pump(r.w, () => r.fake.typings.length >= 1)
    const before = r.w.clock.now()
    await pump(r.w, () => r.fake.typings.length >= 3)
    expect(r.w.clock.now() - before).toBeGreaterThanOrEqual(WECHAT_TYPING_REPEAT_MS)
    ;(await r.w.sessions.open(id)).abort()
    await pump(r.w, () => r.fake.typings.at(-1)?.status === 2)
    const count = r.fake.typings.length
    await pump(r.w, () => r.w.clock.now() - before > 10 * WECHAT_TYPING_REPEAT_MS)
    expect(r.fake.typings).toHaveLength(count)
    expect(new Set(r.fake.typings.map((entry) => `${entry.to} ${entry.ticket}`))).toEqual(new Set(['wx-1 ticket-wx-1']))
    expect(r.fake.count('/ilink/bot/getconfig')).toBe(1)
    expect(r.fake.sent).toEqual([])
  })

  it('线程在跑、会话自己闲着时不显示', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(1, 'wx-1', '你好')])
    await pump(r.w, () => r.fake.sent.length === 1)
    await pump(r.w, () => r.fake.typings.length === 0 || r.fake.typings.at(-1)?.status === 2)
    const shown = r.fake.typings.length
    const [card] = await wechatCards(r.w, 'wx-1')
    const thread = await r.w.sessions.create({ kind: 'coding', parentSessionId: card.id, title: '慢活' })
    await thread.send({ text: '!hang' })
    const from = r.w.clock.now()
    await pump(r.w, () => r.w.clock.now() - from > 4 * WECHAT_TYPING_REPEAT_MS)
    expect(r.fake.typings).toHaveLength(shown)
    thread.abort()
    await thread.idle()
  })

  it('微信不接受时不影响收发、不进 lastError,一分钟后重新取票再试', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.typingRets([-1])
    const id = await hangingChat(r)
    await pump(r.w, () => r.fake.count('/ilink/bot/sendtyping') === 1)
    const refused = r.w.clock.now()
    await pump(r.w, () => r.fake.typings.length === 1)
    expect(r.w.clock.now() - refused).toBeGreaterThanOrEqual(WECHAT_TYPING_RETRY_MS - 1_000)
    expect(r.fake.count('/ilink/bot/getconfig')).toBe(2)
    expect((await r.wechat.queries.status({})).lastError).toBeNull()
    ;(await r.w.sessions.open(id)).abort()
  })
})

describe('微信:从电脑上发到微信', SCENARIO, () => {
  it('没打开时写 #微信 当场报错;登录后本人还没说过话时说明原因;说过一句话之后发给本人', async () => {
    const r = await rig()
    const project = await r.w.sessions.create({ kind: 'project', workdir: r.w.workdir })
    const write = async (content: string): Promise<string> => {
      await project.send({ text: writeWechat(content) })
      await project.idle()
      return results(r, project.id)
    }
    expect(await write('一')).toContain('微信没连接,这条没发出去')
    await loggedIn(r)
    expect(await write('二')).toContain('要用户先在微信里发来一句话')
    r.fake.deliver([textMessage(1, FAKE_OWNER_ID, '在吗')])
    await pump(r.w, () => r.fake.sent.length === 1)
    expect(await write('三')).toContain('已发到微信')
    await pump(r.w, () => r.fake.sent.length === 2)
    await settle()
    expect(r.fake.sent.map(({ to, text }) => [to, text])).toEqual([[FAKE_OWNER_ID, 'echo(1): 在吗'], [FAKE_OWNER_ID, '三']])
  })

  it('连着但一时发不出去:写的时候不报错,恢复后按写的顺序补送', async () => {
    const r = await rig()
    await loggedIn(r)
    r.fake.deliver([textMessage(1, FAKE_OWNER_ID, '在吗')])
    await pump(r.w, () => r.fake.sent.length === 1)
    r.fake.holdSends(503)
    const project = await r.w.sessions.create({ kind: 'project', workdir: r.w.workdir })
    for (const text of ['甲', '乙', '丙']) {
      await project.send({ text: writeWechat(text) })
      await project.idle()
    }
    expect((await results(r, project.id)).match(/已发到微信/g)).toHaveLength(3)
    r.fake.holdSends(null)
    await pump(r.w, () => r.fake.sent.length === 4, { tick: 1_000 })
    expect(r.fake.sent.slice(1).map((entry) => entry.text)).toEqual(['甲', '乙', '丙'])
  })
})
