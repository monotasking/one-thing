import path from 'node:path'
import { promises as fs } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionChannelPeer } from '@onething/contract/session-records'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'
import { threadsExtension } from '../../extensions/threads/threads-extension.js'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import { CHANNEL_PROGRESS_DELAY_MS, Channels, type Channel, type ChannelContent, type ChannelProgress } from '../channel.js'

interface FakeChannel {
  connected: boolean
  owner: SessionChannelPeer | null
  progress: Channel['abilities']['progress']
  readonly sent: Array<{ readonly to: string; readonly content: ChannelContent }>
  readonly shown: Array<{ readonly to: string; readonly progress: ChannelProgress }>
  api: ExtensionApi | null
}

const OWNER: SessionChannelPeer = { kind: 'user', id: 'me/1', name: '我' }
const live: { world: World | null } = { world: null }

afterEach(async () => {
  await live.world?.dispose()
  live.world = null
})

async function worldWith(patch: Partial<Pick<FakeChannel, 'connected' | 'owner' | 'progress'>> = {}): Promise<{ readonly w: World; readonly im: FakeChannel }> {
  const im: FakeChannel = { connected: true, owner: OWNER, progress: 'edit', sent: [], shown: [], api: null, ...patch }
  const extension = defineExtension({
    manifest: { id: 'fake-im', name: '假渠道', version: '0.0.0', description: '测试用的渠道。', channels: ['fake-im'] },
    activate(api) {
      im.api = api
      api.channels.register({
        id: 'fake-im', label: '假IM', abilities: { files: true, tables: false, progress: im.progress },
        connected: () => im.connected,
        owner: () => im.owner,
        send: async (to, content) => { im.sent.push({ to, content }) },
        progress: (to, progress) => { im.shown.push({ to, progress }) },
      })
    },
  })
  const w = live.world = await buildWorld({ extensions: [threadsExtension, workspaceExtension, extension] })
  return { w, im }
}

const eachTurn = (directive: string): string => `${directive}\n!tool nothing {}`
const writeIm = (content: string): string => eachTurn(`!tool write ${JSON.stringify({ path: '#假IM', content })}`)

async function lastResult(w: World, sessionId: string): Promise<string> {
  const results = (await w.sessions.readLedger(sessionId)).flatMap((record) => (record.type === 'toolCall/result' ? [JSON.stringify(record.data)] : []))
  return results.at(-1) ?? ''
}

async function say(w: World, sessionId: string, text: string): Promise<string> {
  const session = await w.sessions.open(sessionId)
  await session.send({ text })
  await session.idle()
  return lastResult(w, sessionId)
}

async function imSession(im: FakeChannel, peer: SessionChannelPeer = OWNER): Promise<string> {
  return (await im.api!.sessions.create({ kind: 'project', title: '渠道会话', channel: { peer } })).id
}

async function tick(w: World): Promise<void> {
  for (let i = 0; i < 6; i++) {
    w.clock.advance(CHANNEL_PROGRESS_DELAY_MS)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function until(w: World, condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await condition()) return
    await tick(w)
  }
  throw new Error('等不到条件成立')
}

const namesOf = async (w: World, sessionId: string): Promise<string[]> => (await w.sessions.task(sessionId)).open.names.map((entry) => entry.name)

describe('渠道:只有写给它的才发', () => {
  it('渠道会话里说的话不发,写 #名字 的才发给这个会话的对方;带文件时文字和文件一起交给渠道', async () => {
    const { w, im } = await worldWith()
    const id = await imSession(im, { kind: 'user', id: 'someone', name: '某人' })
    await say(w, id, '你好')
    expect(im.sent).toEqual([])
    expect(await say(w, id, writeIm('测试过了'))).toContain('已发到假IM')
    const file = path.join(w.workdir, '报告.txt')
    await fs.writeFile(file, '内容')
    await w.sessions.configure(id, { set: { yolo: true } })
    await say(w, id, eachTurn(`!tool write ${JSON.stringify({ path: '#假IM', content: '在这里', from: file })}`))
    expect(im.sent.map(({ to, content }) => ({ to, text: content.text, files: content.files.map((entry) => entry.name) }))).toEqual([
      { to: 'someone', text: '测试过了', files: [] },
      { to: 'someone', text: '在这里', files: ['报告.txt'] },
    ])
    expect(new Set(im.sent.map((entry) => entry.content.id)).size).toBe(2)
  })

  it('别的顶层会话也能写,发给用户自己绑定的账号;线程没有这个名字,写了报没有', async () => {
    const { w, im } = await worldWith()
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '项目' })
    const thread = await w.sessions.create({ kind: 'coding', parentSessionId: project.id, title: '线程' })
    expect(await namesOf(w, project.id)).toContain('假IM')
    expect(await namesOf(w, thread.id)).toEqual(['项目'])
    await say(w, project.id, writeIm('做完了'))
    expect(im.sent.map(({ to, content }) => [to, content.text])).toEqual([[OWNER.id, '做完了']])
    expect(await say(w, thread.id, writeIm('我也想发'))).toContain('没有 #假IM')
    expect(im.sent).toHaveLength(1)
  })

  it('没连着:名字不在表里,写了当场报错说没连接;连着但不知道用户是谁时说明要先发来一句话;连上后立刻能写', async () => {
    const { w, im } = await worldWith({ connected: false, owner: null })
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '项目' })
    expect(await namesOf(w, project.id)).toEqual([])
    expect(await say(w, project.id, writeIm('一'))).toContain('假IM没连接,这条没发出去')
    im.connected = true
    expect(await namesOf(w, project.id)).toEqual([])
    expect(await say(w, project.id, writeIm('二'))).toContain('要用户先在假IM里发来一句话')
    im.owner = OWNER
    expect(await say(w, project.id, writeIm('三'))).toContain('已发到假IM')
    expect(im.sent.map((entry) => entry.content.text)).toEqual(['三'])
  })

  it('环境块写明对方是谁、能不能收文件和表格;没有 write 的会话不列', async () => {
    const { w, im } = await worldWith()
    const block = async (id: string): Promise<string> => (await w.sessions.task(id)).memory.turn.map((entry) => entry.text).join('\n')
    expect(await block(await imSession(im))).toContain('#假IM 假IM chat with "我" (the user reads you here); text and files, no tables (write)')
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir })
    expect(await block(project.id)).toContain('#假IM the user\'s own 假IM, only when they ask you to send something there; text and files, no tables (write)')
    await project.configure({ set: { tools: ['read'] } })
    expect(await block(project.id)).not.toContain('#假IM')
  })
})

describe('渠道:过程', () => {
  it('会话在跑、线程在跑时把「谁在做什么」交给渠道,都停下交一次空的;一条消息都不多发', async () => {
    const { w, im } = await worldWith()
    const id = await imSession(im)
    const thread = await w.sessions.create({ kind: 'coding', parentSessionId: id, title: '修登录' })
    const [own, child] = [await w.sessions.open(id), await w.sessions.open(thread.id)]
    await own.send({ text: '!hang' })
    await until(w, () => im.shown.length === 1)
    expect(im.shown[0]).toEqual({ to: OWNER.id, progress: [{ thread: null, state: 'running', doing: '模型在回答' }] })
    await child.send({ text: '!hang' })
    await until(w, () => im.shown.at(-1)?.progress.length === 2)
    expect(im.shown.at(-1)?.progress[1]).toEqual({ thread: 'T1 修登录', state: 'running', doing: '模型在回答' })
    own.abort()
    child.abort()
    await own.idle()
    await child.idle()
    await until(w, () => im.shown.at(-1)?.progress.length === 0)
    const count = im.shown.length
    await tick(w)
    expect(im.shown).toHaveLength(count)
    expect(im.sent).toEqual([])
  })

  it('群里只说谁在跑,不带命令和路径', async () => {
    const { w, im } = await worldWith()
    const id = await imSession(im, { kind: 'group', id: 'g-1' })
    const session = await w.sessions.open(id)
    await session.send({ text: '!hang' })
    await until(w, () => im.shown.length > 0)
    expect(im.shown[0]).toEqual({ to: 'g-1', progress: [{ thread: null, state: 'running', doing: null }] })
    session.abort()
    await session.idle()
  })

  it.each([['不支持过程的渠道', { progress: 'none' as const }], ['没连着的渠道', { connected: false }]])('%s 什么都收不到,也没有拿普通消息代替', async (_name, patch) => {
    const { w, im } = await worldWith(patch)
    await say(w, await imSession(im), '你好')
    await tick(w)
    expect(im.shown).toEqual([])
    expect(im.sent).toEqual([])
  })

  it('不挂渠道的会话在跑,渠道里不显示', async () => {
    const { w, im } = await worldWith()
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir })
    await say(w, project.id, '你好')
    await tick(w)
    expect(im.shown).toEqual([])
  })
})

describe('渠道的登记', () => {
  const channel = (id: string, label: string): Channel => ({ id, label, abilities: { files: true, tables: true, progress: 'none' }, connected: () => true, owner: () => null, send: async () => {} })

  it('id 或名字重了、名字写不成 #名字 的当场报错;退掉以后能再登记', () => {
    const channels = new Channels()
    const off = channels.register(channel('a', '甲'))
    expect(() => channels.register(channel('a', '乙'))).toThrow('重了')
    expect(() => channels.register(channel('b', '甲'))).toThrow('重了')
    for (const label of ['12', '有 空白', '#甲', '甲:乙', '']) expect(() => channels.register(channel('c', label))).toThrow('#名字')
    expect(() => channels.register(channel('a/b', '丙'))).toThrow('斜杠')
    off()
    expect(channels.get('a')).toBeNull()
    channels.register(channel('a', '甲'))
  })
})
