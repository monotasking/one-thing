import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import { ExtensionApiError, Provider, Tool, defineExtension, type ApiKeySource, type BalanceSource, type ExtensionApi, type ExtensionDefinition, type InboxSource, type ModelInfo, type OAuthFlow, type ProviderCapabilities, type ProviderStreamResult, type ToolContext, type ExtensionCredentialsApi } from '@onething/backend-next/extension'
import { currentToolCall, type ToolSelection } from '@onething/backend-next/toolkit'
import { assembleBackend, type Backend } from '../backend.js'
import { fakeProviderExtension } from '../extensions/fake-provider/fake-provider-extension.js'

let root: string
let backend: Backend | null = null
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-ext-api-')) })
afterEach(async () => {
  await backend?.dispose()
  backend = null
  await fs.rm(root, { recursive: true, force: true })
})

const ext = (id: string, activate: ExtensionDefinition['activate'], manifest: Partial<ExtensionDefinition['manifest']> = {}) =>
  defineExtension({ manifest: { id, name: id, version: '0', description: id, ...manifest }, activate })

async function assemble(extensions: ExtensionDefinition[], profile: string[] = []): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions, defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false, profile })
  return backend
}

async function waitFor(condition: () => Promise<boolean>, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

describe('扩展经 api 用到的通用件', () => {
  it('api.storage 落在 store/ext/<id>/<类>/ 下,只许清单声明的类;没声明存储的扩展一碰就抛', async () => {
    let undeclared: unknown = null
    const b = await assemble([
      ext('cache-user', async (api) => {
        await api.storage.writeJson('derived', 'models.json', { fetchedAt: 1 })
      }, { storage: { kinds: ['derived'] } }),
      ext('no-storage', (api) => {
        try { api.storage.dir('truth') } catch (err) { undeclared = err }
      }),
    ])
    expect(await b.storage.readJson(path.join(root, 'store', 'ext', 'cache-user', 'derived', 'models.json'))).toEqual({ fetchedAt: 1 })
    expect(String(undeclared)).toMatch(/没有声明 truth/)
  })

  it('api.settings 读的是自己那一节,经命令改了 onChange 收到;清单没声明 settings 的扩展一碰就抛', async () => {
    const changes: Array<readonly string[]> = []
    let seenValue: unknown = null
    let undeclared: unknown = null
    const b = await assemble([
      ext('cost', (api) => {
        seenValue = api.settings.get()
        api.settings.onChange((_value, keys) => changes.push(keys))
      }, { settings: { version: 1, schema: z.object({ currency: z.enum(['usd', 'cny']).default('usd') }) } }),
      ext('mute', (api) => {
        try { api.settings.get() } catch (err) { undeclared = err }
      }),
    ])
    expect(seenValue).toEqual({ currency: 'usd' })
    await b.settings.patch('cost', { currency: 'cny' })
    expect(changes).toEqual([['currency']])
    expect(String(undeclared)).toMatch(/没有声明 settings/)
  })

  it('api.ledger.read 读一个会话的账本记录(可从某 seq 之后起);没有的会话报错', async () => {
    let reader: ((id: string, after?: number) => Promise<readonly { type: string; seq: number }[]>) | null = null
    const b = await assemble([fakeProviderExtension, ext('auditor', (api) => { reader = (id, after) => api.ledger.read(id, after === undefined ? undefined : { after }) })])
    const session = await b.sessions.create({ title: '审计', workdir: root })
    await session.send({ text: '你好' })
    await session.idle()
    const all = await reader!(session.id)
    expect(all.map((r) => r.type).slice(0, 4)).toEqual(['ledger/opened', 'session/created', 'message/user', 'run/start'])
    expect(all.at(-1)?.type).toBe('run/end')
    const tail = await reader!(session.id, all[2].seq)
    expect(tail[0]?.type).toBe('run/start')
    await expect(reader!('ghost')).rejects.toThrow(/没有这个会话/)
  })

  it('api.ledger.append 只许写 ext/<自己>/ 的记录;api.sessions.rename 记 session/renamed 带 by ext:<id>;api.sessions.get / environment 读折出来的会话与环境', async () => {
    let hooks: { append(id: string, type: string): Promise<number>; rename(id: string, t: string): Promise<void>; title(id: string): Promise<string | null>; model(id: string): Promise<string> } | null = null
    const b = await assemble([fakeProviderExtension, ext('noter', (api) => {
      hooks = {
        append: (id, type) => api.ledger.append(id, { type: type as `ext/${string}`, data: { note: 1 } }),
        rename: (id, t) => api.sessions.rename(id, t),
        title: async (id) => (await api.sessions.get(id)).meta.title,
        model: async (id) => (await api.sessions.task(id)).settings.modelId,
      }
    })])
    const session = await b.sessions.create({ workdir: root })
    await expect(hooks!.append(session.id, 'ext/other/x')).rejects.toThrow(/只能写自己的记录类型/)
    await hooks!.append(session.id, 'ext/noter/x')
    expect(session.fold().ext.noter).toEqual([expect.objectContaining({ type: 'ext/noter/x', data: { note: 1 } })])
    expect(await hooks!.title(session.id)).toBeNull()
    await hooks!.rename(session.id, '改名')
    expect(await hooks!.title(session.id)).toBe('改名')
    expect((await session.records()).find((r) => r.type === 'session/renamed')?.data).toEqual({ title: '改名', by: 'ext:noter' })
    expect(await hooks!.model(session.id)).toBe('fake-1')
  })

  it('api.sessions.messagesOnBranch 缺省读当前对话、给 branchId 读那条分支(含分叉点之前的根分支消息);没有的分支答 BRANCH_NOT_FOUND', async () => {
    let read: ((id: string, branchId?: string) => Promise<readonly { readonly content?: unknown; readonly role: string }[]>) | null = null
    const b = await assemble([fakeProviderExtension, ext('reader', (api) => { read = (id, branchId) => api.sessions.messagesOnBranch(id, branchId) })])
    const session = await b.sessions.create()
    const { messageId: fork } = await session.send({ text: '根 一' })
    await session.idle()
    const { branchId } = await session.branch({ fromMessageId: fork })
    await session.send({ text: '支 二', source: 'job:1', branchId })
    await session.idle()
    await session.send({ text: '根 三' })
    await session.idle()
    const users = async (branch?: string): Promise<unknown[]> => (await read!(session.id, branch)).filter((m) => m.role === 'user').map((m) => m.content)
    expect(await users()).toEqual(['根 一', '根 三'])
    expect(await users(branchId)).toEqual(['根 一', '支 二'])
    await session.restore(branchId)
    expect(await users()).toEqual(['根 一', '支 二'])
    await expect(read!(session.id, 'ghost')).rejects.toMatchObject({ code: 'BRANCH_NOT_FOUND' })
  })

  it('api.models.complete 不给模型就用会话环境的;发 request.after 带 purpose;api.models.info 答目录三格;api.signals.emit 只许自己前缀', async () => {
    const after: string[] = []
    const signals: Array<[string, unknown]> = []
    let hooks: { complete(sessionId: string): Promise<string>; info(): unknown; emit(name: string): void } | null = null
    const b = await assemble([fakeProviderExtension, ext('helper', (api) => {
      api.stages.observe('request.after', (r) => { after.push(`${r.purpose}:${r.modelId}`) })
      hooks = {
        complete: async (sessionId) => (await api.models.complete({ sessionId, purpose: 'title', messages: [{ id: 'm', role: 'user', content: [{ kind: 'text', text: '起个标题' }] }] })).text,
        info: () => api.models.info('fake', 'fake-1', { spaceId: 'default' }),
        emit: (name) => api.signals.emit(name, { ok: true }),
      }
    })])
    b.signals.onAny((name, payload) => { if (name.startsWith('helper.')) signals.push([name, payload]) })
    const session = await b.sessions.create({ workdir: root, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    expect(await hooks!.complete(session.id)).toBe('echo(1): 起个标题')
    await b.host.settled()
    expect(after).toEqual(['title:fake-counted'])
    expect(hooks!.info()).toMatchObject({ id: 'fake-1', contextWindow: 8_000 })
    expect(() => hooks!.emit('other.changed')).toThrow(/只能发自己契约里的信号/)
    hooks!.emit('helper.changed')
    expect(signals).toEqual([['helper.changed', { ok: true }]])
  })

  it('api.tools.registerSet 登记的集合经 api.tools.resolve 展开(可以含核心的 local);扩展停用后集合跟着注销,再挑它进 unknown', async () => {
    let hooks: { resolve(selection: readonly string[]): ToolSelection } | null = null
    const b = await assemble([
      ext('kit', (api) => { api.tools.registerSet({ id: 'kit-files', members: ['write', 'read', 'local'] }) }),
      ext('picker', (api) => { hooks = { resolve: (selection) => api.tools.resolve(selection) } }),
    ])
    expect(hooks!.resolve(['kit-files'])).toEqual({ tools: ['bash', 'edit', 'read', 'stop', 'write'], unknown: [] })
    expect(() => b.toolkit.registerSet({ id: 'kit-files', members: [] }, 'ext:other')).toThrow(/kit-files/)
    await b.host.deactivate('kit')
    expect(hooks!.resolve(['kit-files', 'read'])).toEqual({ tools: ['read'], unknown: ['kit-files'] })
  })

  it('api.sessions.invalidate(sessionId) 只重算那个会话:它的 inputsHash 变、发 task.changed;另一个会话的 inputsHash 不变、不发信号;不给 id 照旧全部重算', async () => {
    const notes = new Map<string, string>()
    let invalidate: ((sessionId?: string) => void) | null = null
    const b = await assemble([fakeProviderExtension, ext('notes', (api) => {
      invalidate = (sessionId) => { api.sessions.invalidate(sessionId) }
      api.stages.transform('memory', ({ identity }) => ({ turn: [{ key: 'note', text: notes.get(identity.id) ?? '无' }] }))
    })])
    const a = await b.sessions.create()
    const c = await b.sessions.create()
    const noteOf = (session: typeof a): unknown => session.task().memory.turn.find((block) => block.key === 'note')?.text
    const hashA = a.task().inputsHash
    const hashC = c.task().inputsHash
    const changed: string[] = []
    b.signals.on('task.changed', (payload) => { changed.push((payload as { id: string }).id) })
    notes.set(a.id, 'A 改了')
    notes.set(c.id, 'C 也改了')
    invalidate!(a.id)
    await waitFor(async () => changed.length > 0)
    expect(changed).toEqual([a.id])
    expect(a.task().inputsHash).not.toBe(hashA)
    expect(noteOf(a)).toBe('A 改了')
    expect(c.task().inputsHash).toBe(hashC)
    expect(noteOf(c)).toBe('无')
    invalidate!()
    await waitFor(async () => changed.includes(c.id))
    expect(noteOf(c)).toBe('C 也改了')
  })

  it('profile 决定 requires:缺能力的扩展 unmet 带原因,status 查询的扩展表里看得到', async () => {
    const b = await assemble([ext('voice', () => {}, { requires: ['speechOutput'] }), ext('plain', () => {})])
    expect(b.host.list()).toMatchObject([
      { id: 'voice', status: 'unmet', reason: '缺宿主能力:speechOutput' },
      { id: 'plain', status: 'active', reason: null },
    ])
    await b.dispose()
    backend = null
    const full = await assemble([ext('voice', () => {}, { requires: ['speechOutput'] })], ['speechOutput'])
    expect(full.host.list()).toMatchObject([{ id: 'voice', status: 'active', reason: null }])
  })

  it('api.sessions.create 建线程(同一套校验)、send 发一句记 source ext:<id>、status 答在飞事实、children 按序号列子会话', async () => {
    let sessions: ExtensionApi['sessions'] | null = null
    const b = await assemble([fakeProviderExtension, ext('lead', (api) => { sessions = api.sessions })])
    const project = await b.sessions.create({ kind: 'project', workdir: root })
    const t1 = await sessions!.create({ title: 'T1', parentSessionId: project.id })
    const t2 = await sessions!.create({ title: 'T2', parentSessionId: project.id })
    await expect(sessions!.create({ parentSessionId: t1.id })).rejects.toMatchObject({ code: 'PARENT_CANNOT_HAVE_THREADS' })
    const sent = await sessions!.send(t1.id, '!hang')
    expect(sent).toMatchObject({ steered: false })
    expect(await sessions!.status(t1.id)).toEqual({ running: true, runningBranches: ['main'], pendingPermissions: 0, lastRunOutcome: null })
    const user = (await b.sessions.readLedger(t1.id)).find((record) => record.type === 'message/user')
    expect(user?.data).toMatchObject({ id: sent.messageId, content: '!hang', source: 'ext:lead' })
    const thread = await b.sessions.open(t1.id)
    expect(thread.abort('user')).toBe(true)
    await thread.idle()
    expect(await sessions!.status(t1.id)).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'aborted' })
    expect((await sessions!.children(project.id)).map((card) => [card.id, card.title, card.ordinal, card.parentSessionId, card.kind, card.workdir])).toEqual([
      [t1.id, 'T1', 1, project.id, 'coding', root],
      [t2.id, 'T2', 2, project.id, 'coding', root],
    ])
    expect(await sessions!.children(t2.id)).toEqual([])
    await expect(sessions!.status('ghost')).rejects.toThrow(/没有这个会话/)
    await expect(sessions!.children('ghost')).rejects.toThrow(/没有这个会话/)
  })

  it('api.sessions.create 带 channel:清单只声明一个渠道时 id 可省、核心填上;声明了多个时必须给且在清单里;没声明却传、或传了没声明的 id 抛 ExtensionApiError 且不建会话;api.sessions.list 可按渠道与对方筛', async () => {
    const apis: Record<string, ExtensionApi['sessions']> = {}
    const b = await assemble([
      ext('im', (api) => { apis.im = api.sessions }, { channels: ['im'] }),
      ext('multi', (api) => { apis.multi = api.sessions }, { channels: ['sms', 'mail'] }),
      ext('plain', (api) => { apis.plain = api.sessions }),
    ])
    const peer = { kind: 'user' as const, id: 'p1', name: '小王' }
    const one = await apis.im.create({ title: 'IM', channel: { peer } })
    expect((await b.sessions.fold(one.id)).meta.channel).toEqual({ id: 'im', peer })
    const mail = await apis.multi.create({ channel: { id: 'mail', peer } })
    expect((await b.sessions.fold(mail.id)).meta.channel).toEqual({ id: 'mail', peer })
    await expect(apis.multi.create({ channel: { peer } })).rejects.toThrow('扩展 multi 声明了 2 个渠道(sms, mail),建渠道会话要给 channel.id')
    await expect(apis.multi.create({ channel: { id: 'im', peer } })).rejects.toThrow('扩展 multi 没有声明渠道 im(声明了:sms, mail),不能建它的会话')
    await expect(apis.im.create({ channel: { id: 'mail', peer } })).rejects.toBeInstanceOf(ExtensionApiError)
    await expect(apis.plain.create({ channel: { peer } })).rejects.toThrow('扩展 plain 的清单没有声明 channels,不能建渠道会话')
    await apis.plain.create({ title: '普通' })
    expect((await b.sessions.cards()).map((card) => card.channel?.id ?? null).sort()).toEqual(['im', 'mail', null].sort())
    expect((await apis.plain.list({ channel: { id: 'im', peerId: 'p1' } })).map((card) => card.id)).toEqual([one.id])
    expect(await apis.plain.list({ channel: { id: 'im', peerId: 'p2' } })).toEqual([])
    expect(await apis.plain.list()).toHaveLength(3)
  })

  it('渠道 id 不合法或被两只扩展声明:装配时就抛 ExtensionLoadError', async () => {
    await expect(assemble([ext('a', () => {}, { channels: ['im'] }), ext('b', () => {}, { channels: ['im'] })])).rejects.toThrow('渠道 im 声明了两次(a 与 b)')
    await expect(assemble([ext('c', () => {}, { channels: ['IM!'] })])).rejects.toThrow('扩展 c 声明的渠道 id 不合法:IM!')
  })

  it('api.secrets 只碰自己 owner(ext:<id>)的密文:set / get / delete;别的扩展同名拿不到;凭证池卡片是 secret、不带原文;credentials remove 删了它 get 就答 null;密文全局,存在缺省空间那份根池子里,status 答的是它', async () => {
    const secrets: Record<string, ExtensionApi['secrets']> = {}
    const b = await assemble([ext('im', (api) => { secrets.im = api.secrets }), ext('mail', (api) => { secrets.mail = api.secrets })])
    expect(await secrets.im.status()).toEqual({ keyring: 'none', state: 'absent' })
    await b.spaces.create({ id: 'work', name: '工作' })
    await secrets.im.set('bot_token', 'tok-im-1')
    expect(await secrets.im.status()).toEqual({ keyring: 'none', state: 'ready' })
    expect(await b.credentials.status('work')).toEqual({ keyring: 'none', state: 'absent' })
    expect(await secrets.im.get('bot_token')).toBe('tok-im-1')
    expect(await secrets.mail.get('bot_token')).toBeNull()
    await secrets.mail.set('bot_token', 'tok-mail-1')
    await secrets.im.set('bot_token', 'tok-im-2')
    expect([await secrets.im.get('bot_token'), await secrets.mail.get('bot_token')]).toEqual(['tok-im-2', 'tok-mail-1'])
    const cards = await b.credentials.of('default').list()
    expect(cards.map((card) => (card.kind === 'secret' ? [card.owner, card.name] : null))).toEqual([['ext:im', 'bot_token'], ['ext:mail', 'bot_token']])
    expect(JSON.stringify(cards)).not.toContain('tok-')
    expect(await secrets.mail.delete('bot_token')).toBe(true)
    expect(await secrets.mail.delete('bot_token')).toBe(false)
    expect(await secrets.im.get('bot_token')).toBe('tok-im-2')
    const imCard = (await b.credentials.of('default').list()).find((card) => card.kind === 'secret')
    await b.credentials.of('default').remove(imCard!.id)
    expect(await secrets.im.get('bot_token')).toBeNull()
  })

  it('api.sessions.observe 收到所有会话追加的每条账本记录(与账本逐条相同、sessionId 对);扩展停用后自动退订;监听者抛错不挡账本', async () => {
    const seen: Array<{ sessionId: string; type: string; seq: number }> = []
    const b = await assemble([
      fakeProviderExtension,
      ext('watcher', (api) => { api.sessions.observe(({ sessionId, record }) => { seen.push({ sessionId, type: record.type, seq: record.seq }) }) }),
      ext('clumsy', (api) => {
        api.sessions.observe(() => { throw new Error('同步抛') })
        api.sessions.observe(async () => { throw new Error('异步抛') })
      }),
    ])
    const quiet = await b.sessions.create()
    const chat = await b.sessions.create()
    await chat.send({ text: '你好' })
    await chat.idle()
    const ledger = await b.sessions.readLedger(chat.id)
    const ofChat = seen.filter((entry) => entry.sessionId === chat.id)
    expect(ofChat).toEqual(ledger.map((record) => ({ sessionId: chat.id, type: record.type, seq: record.seq })))
    const types = ofChat.map((entry) => entry.type)
    expect(types.slice(0, 2)).toEqual(['ledger/opened', 'session/created'])
    expect(types.indexOf('message/user')).toBeLessThan(types.indexOf('run/start'))
    expect(types.at(-1)).toBe('run/end')
    expect(seen.filter((entry) => entry.sessionId === quiet.id).map((entry) => entry.type)).toEqual(['ledger/opened', 'session/created'])
    await b.host.deactivate('watcher')
    const before = seen.length
    await chat.send({ text: '再来一句' })
    await chat.idle()
    expect(seen).toHaveLength(before)
    expect((await b.sessions.readLedger(chat.id)).filter((record) => record.type === 'run/end')).toHaveLength(2)
  })

  it('api.sessions.status 与账本追加同步:监听者收到 run/start 时 running 已是 true、run/end 时已是 false、permission/asked 时 pendingPermissions 已是 1、permission/answered 时已回 0', async () => {
    let sessions: ExtensionApi['sessions'] | null = null
    const seen: Array<{ type: string; running: boolean; pending: number }> = []
    const b = await assemble([fakeProviderExtension, ext('lead', (api) => {
      sessions = api.sessions
      api.sessions.observe(async ({ sessionId, record }) => {
        if (!['run/start', 'run/end', 'permission/asked', 'permission/answered'].includes(record.type)) return
        const status = await api.sessions.status(sessionId)
        seen.push({ type: record.type, running: status.running, pending: status.pendingPermissions })
      })
    })])
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    const session = await b.sessions.create({ workdir })
    await session.send({ text: '!tool write {"path":"../b.txt","content":"B"}' })
    await waitFor(async () => seen.some((entry) => entry.type === 'permission/asked'))
    expect((await sessions!.status(session.id)).pendingPermissions).toBe(1)
    expect(session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')).toBe(true)
    await session.idle()
    await waitFor(async () => seen.length === 4)
    expect(seen).toEqual([
      { type: 'run/start', running: true, pending: 0 },
      { type: 'permission/asked', running: true, pending: 1 },
      { type: 'permission/answered', running: true, pending: 0 },
      { type: 'run/end', running: false, pending: 0 },
    ])
  })

  it('api.sessions.status 的 pendingPermissions 数权限桌上这个会话没答的卡:写工作目录外的卡挂着是 1,答了回 0、收场 completed', async () => {
    let sessions: ExtensionApi['sessions'] | null = null
    const b = await assemble([fakeProviderExtension, ext('lead', (api) => { sessions = api.sessions })])
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    const project = await b.sessions.create({ kind: 'project', workdir })
    const thread = await sessions!.create({ parentSessionId: project.id })
    await sessions!.send(thread.id, '!tool write {"path":"../a.txt","content":"A"}')
    await waitFor(async () => (await sessions!.status(thread.id)).pendingPermissions === 1)
    expect(await sessions!.status(thread.id)).toEqual({ running: true, runningBranches: ['main'], pendingPermissions: 1, lastRunOutcome: null })
    expect(await sessions!.status(project.id)).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: null })
    const opened = await b.sessions.open(thread.id)
    expect(opened.respondPermission(opened.pendingPermissions()[0].requestId, 'allow')).toBe(true)
    await opened.idle()
    expect(await sessions!.status(thread.id)).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' })
    expect(await fs.readFile(path.join(root, 'a.txt'), 'utf8')).toBe('A')
  })

  it('api.inbox.registerSource 的来源固定 ext:<id>(去重键照收件账本的规矩);api.inbox.observe 收到别的扩展收的每条事件、监听者抛错不挡;api.inbox.read 读收件账本;停用后 observe 自动退订、留着的事件源句柄再收件就抛', async () => {
    let mail: InboxSource | null = null
    let read: ExtensionApi['inbox']['read'] | null = null
    const seen: Array<[number, string, string]> = []
    const b = await assemble([
      ext('mail', (api) => { mail = api.inbox.registerSource() }),
      ext('watcher', (api) => {
        read = api.inbox.read
        api.inbox.observe((record: SealedInboxRecord) => { if (record.type === 'event/received' || record.type === 'event/missed') seen.push([record.seq, record.type, record.data.source]) })
      }),
      ext('clumsy', (api) => {
        api.inbox.observe(() => { throw new Error('同步抛') })
        api.inbox.observe(async () => { throw new Error('异步抛') })
      }),
    ])
    expect(mail!.source).toBe('ext:mail')
    const first = await mail!.receive('message', { from: 'a' }, { dedupeKey: 'm-1' })
    expect(first.data).toMatchObject({ source: 'ext:mail', kind: 'message', payload: { from: 'a' }, dedupeKey: 'm-1' })
    expect((await mail!.receive('message', { from: 'a' }, { dedupeKey: 'm-1' })).seq).toBe(first.seq)
    const missed = await mail!.missed('digest', 1234, { digestId: 'weekly' })
    expect(missed.data).toMatchObject({ source: 'ext:mail', kind: 'digest', dueAt: 1234, payload: { digestId: 'weekly' } })
    expect(seen).toEqual([[first.seq, 'event/received', 'ext:mail'], [missed.seq, 'event/missed', 'ext:mail']])
    expect((await read!()).map((record) => record.type)).toEqual(['ledger/opened', 'event/received', 'event/missed'])
    expect(await read!({ after: first.seq })).toEqual(await b.inbox.read({ after: first.seq }))
    await b.host.deactivate('watcher')
    await b.inbox.receive('ext:other', 'ping', null)
    expect(seen).toHaveLength(2)
    await b.host.deactivate('mail')
    await expect(mail!.receive('message', { from: 'b' })).rejects.toThrow(/已停用/)
    await expect(mail!.missed('digest', 1)).rejects.toThrow(/已停用/)
    expect((await b.inbox.read()).filter((record) => record.type === 'event/received')).toHaveLength(2)
  })

  it('api.jobs.start 起的 Job 记 by ext:<id>、标题可给;api.jobs.get 答折出的状态;api.jobs.observe 收到每条 Job 账本追加(监听者抛错不挡),停用后自动退订', async () => {
    let jobs: ExtensionApi['jobs'] | null = null
    const seen: Array<[string, string]> = []
    const b = await assemble([
      ext('flows', (api) => { jobs = api.jobs }),
      ext('watcher', (api) => {
        api.jobs.observe((info) => { seen.push([info.jobId, info.record.type]) })
        api.jobs.observe(() => { throw new Error('监听者抛了') })
      }),
    ])
    const started = await jobs!.start({ id: 'ask', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }, { n: 1 }, { title: '扩展起的', spaceId: 'default' })
    expect(started).toMatchObject({ by: 'ext:flows', title: '扩展起的', input: { n: 1 }, status: 'running' })
    await waitFor(async () => seen.length === 4)
    expect((await jobs!.get(started.id)).status).toBe('waiting')
    expect(seen).toEqual([[started.id, 'ledger/opened'], [started.id, 'job/created'], [started.id, 'job/node-started'], [started.id, 'job/waiting']])
    await b.host.deactivate('watcher')
    await b.jobs.commands.confirm(started.id, undefined)
    await waitFor(async () => (await jobs!.get(started.id)).status === 'completed')
    expect(seen).toHaveLength(4)
    await expect(jobs!.get('ghost')).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
  })

  it('api.credentials.in(spaceId).forProvider 只给在那个空间登记了那家服务商的扩展(别的扩展、没人登记的服务商都抛 ExtensionApiError),只交 apiKey 条目(oauth 令牌不出核心);onChange 收到 add / remove,停用后自动退订;status 谁都能问', async () => {
    let vendor: ExtensionCredentialsApi | null = null
    let snoop: ExtensionCredentialsApi | null = null
    const changes: string[] = []
    const b = await assemble([
      ext('vendor', (api) => {
        api.providers.register(new StubProvider('acme'))
        api.credentials.in('default').onChange('acme', () => { changes.push('acme') })
        vendor = api.credentials.in('default')
      }),
      ext('snoop', (api) => { snoop = api.credentials.in('default') }),
    ])
    expect(await vendor!.forProvider('acme')).toEqual([])
    const card = await b.credentials.of('default').add({ providerId: 'acme', secret: 'sk-acme-secret' })
    expect((await vendor!.forProvider('acme')).map((entry) => [entry.id, entry.secret])).toEqual([[card.id, 'sk-acme-secret']])
    await b.credentials.of('default').saveLogin('acme', { account: { subject: 'user-1' }, registration: {}, token: { accessToken: 'at-acme', refreshToken: 'rt-acme', expiresAt: 5_000, scopes: [] } })
    expect((await vendor!.forProvider('acme')).map((entry) => entry.kind)).toEqual(['apiKey'])
    await expect(snoop!.forProvider('acme')).rejects.toBeInstanceOf(ExtensionApiError)
    await expect(snoop!.forProvider('acme')).rejects.toThrow('扩展 snoop 在空间 default 里没有登记服务商 acme(登记者:ext:vendor)')
    await expect(vendor!.forProvider('ghost')).rejects.toThrow('没有登记服务商 ghost(登记者:没有)')
    expect(() => snoop!.onChange('acme', () => {})).toThrow(ExtensionApiError)
    expect(await snoop!.status()).toEqual({ keyring: 'none', state: 'ready' })
    await b.credentials.of('default').remove(card.id)
    expect(changes).toEqual(['acme', 'acme', 'acme'])
    await b.host.deactivate('vendor')
    await b.credentials.of('default').add({ providerId: 'acme', secret: 'sk-after' })
    expect(changes).toEqual(['acme', 'acme', 'acme'])
    expect(b.providers.has('default', 'acme')).toBe(false)
  })

  it('api.providers.registerWithOAuth:造一次就登记服务商与登录流程,create 拿到的钥匙来源没登录时答 401;造出来的 id 不对抛 ExtensionApiError 且什么都没登记;注销函数两样一起撤;停用扩展也撤', async () => {
    const flow: OAuthFlow = {
      callbackPath: '/cb', preferredPorts: [],
      begin: async () => ({ url: 'https://auth.example.test/authorize', attempt: null }),
      finish: async () => { throw new Error('不登录') },
      refresh: async () => { throw new Error('不刷新') },
    }
    const sources: ApiKeySource[] = []
    let wrongId: unknown = null
    let off: (() => void) | null = null
    const b = await assemble([
      ext('vendor-a', (api) => {
        off = api.providers.registerWithOAuth({ providerId: 'acme-oauth', flow, create: (access) => { sources.push(access); return new StubProvider('acme-oauth') } })
        try {
          api.providers.registerWithOAuth({ providerId: 'other-oauth', flow, create: () => new StubProvider('not-other') })
        } catch (err) {
          wrongId = err
        }
      }),
      ext('vendor-b', (api) => { api.providers.registerWithOAuth({ providerId: 'b-oauth', flow, create: () => new StubProvider('b-oauth') }) }),
    ])
    expect(wrongId).toBeInstanceOf(ExtensionApiError)
    expect(String(wrongId)).toContain('造出来的服务商 id 是 not-other')
    expect([b.providers.has('default', 'acme-oauth'), b.providers.has('default', 'other-oauth'), b.providers.has('default', 'not-other')]).toEqual([true, false, false])
    expect(b.logins.providers()).toEqual(['acme-oauth', 'b-oauth'])
    expect(sources).toHaveLength(1)
    await expect(sources[0].current()).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    off!()
    expect(b.providers.has('default', 'acme-oauth')).toBe(false)
    expect(b.logins.providers()).toEqual(['b-oauth'])
    await expect(b.logins.start('default', 'acme-oauth')).rejects.toMatchObject({ code: 'OAUTH_NOT_SUPPORTED' })
    await b.host.deactivate('vendor-b')
    expect(b.providers.has('default', 'b-oauth')).toBe(false)
    expect(b.logins.providers()).toEqual([])
  })

  it('api.providers.registerWithApiKey 带 balance:查法跟着服务商登记进核心(查的是那一条凭证自己的钥匙);不带就查不了;注销函数与停用扩展都把查法一起撤', async () => {
    const probe = (providerId: string): BalanceSource => ({ request: (apiKey) => { throw new Error(`probe ${providerId} ${apiKey}`) }, read: () => null })
    let off: (() => void) | null = null
    const b = await assemble([
      ext('vendor-a', async (api) => { off = await api.providers.registerWithApiKey({ providerId: 'acme', create: () => new StubProvider('acme'), balance: probe('acme') }) }),
      ext('vendor-b', async (api) => { await api.providers.registerWithApiKey({ providerId: 'b-keyed', create: () => new StubProvider('b-keyed'), balance: probe('b-keyed') }) }),
      ext('vendor-c', async (api) => { await api.providers.registerWithApiKey({ providerId: 'c-plain', create: () => new StubProvider('c-plain') }) }),
    ])
    const acme = await b.credentials.of('default').add({ providerId: 'acme', secret: 'sk-acme' })
    const keyed = await b.credentials.of('default').add({ providerId: 'b-keyed', secret: 'sk-b' })
    const plain = await b.credentials.of('default').add({ providerId: 'c-plain', secret: 'sk-c' })
    await expect(b.balances.check('default', acme.id)).rejects.toThrow('probe acme sk-acme')
    await expect(b.balances.check('default', keyed.id)).rejects.toThrow('probe b-keyed sk-b')
    await expect(b.balances.check('default', plain.id)).rejects.toMatchObject({ code: 'BALANCE_NOT_SUPPORTED' })
    off!()
    expect(b.providers.has('default', 'acme')).toBe(false)
    await expect(b.balances.check('default', acme.id)).rejects.toMatchObject({ code: 'BALANCE_NOT_SUPPORTED' })
    await b.host.deactivate('vendor-b')
    expect(b.providers.has('default', 'b-keyed')).toBe(false)
    await expect(b.balances.check('default', keyed.id)).rejects.toMatchObject({ code: 'BALANCE_NOT_SUPPORTED' })
  })
})

class StubProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: false, reasoning: false, imageOutput: false }

  constructor(readonly id: string) {
    super()
  }

  catalog(): readonly ModelInfo[] {
    return []
  }

  async streamTurn(): Promise<ProviderStreamResult> {
    return { finish: 'stop', usage: { inputTokens: 0, outputTokens: 0 }, toolCalls: [] }
  }
}

const wordSettings = { version: 1, scope: 'space' as const, schema: z.object({ word: z.string().default('无') }) }

class SpaceWordTool extends Tool<Record<string, never>> {
  readonly id = 'space_word'
  readonly description = '答这个会话所在空间的那个词'
  readonly inputSchema = { type: 'object' }

  constructor(private readonly api: ExtensionApi, private readonly seen: string[]) {
    super()
  }

  parse(): Record<string, never> {
    return {}
  }

  run(_args: Record<string, never>, ctx: ToolContext): Promise<{ text: string }> {
    const answer = `${ctx.spaceId}/${currentToolCall()?.spaceId ?? '?'}:${this.api.settings.in(ctx.spaceId).get<{ word: string }>().word}`
    this.seen.push(answer)
    return Promise.resolve({ text: answer })
  }
}

describe('扩展读按空间的设置', () => {
  it('按空间的节要显式给空间:阶段回调用 ctx.spaceId、工具用 ToolContext.spaceId,读到的是会话所在空间的那份;api.settings.get() / patch() 直接抛 ExtensionApiError', async () => {
    const toolSeen: string[] = []
    let api: ExtensionApi | null = null
    const b = await assemble([fakeProviderExtension, ext('spaced', (extensionApi) => {
      api = extensionApi
      extensionApi.tools.register(new SpaceWordTool(extensionApi, toolSeen))
      extensionApi.stages.transform('settings', () => ({ requiredTools: ['space_word'] }))
      extensionApi.stages.transform('memory', (_memory, ctx) => ({
        system: [{ id: 'spaced-word', text: `词:${extensionApi.settings.in(ctx.spaceId).get<{ word: string }>().word}`, order: 0 }],
      }))
    }, { settings: wordSettings })])
    await b.spaces.create({ id: 'work', name: '工作' })
    await b.settings.patch('spaced', { word: '甲' }, 'default')
    await api!.settings.in('work').patch({ word: '乙' })
    expect(() => api!.settings.get()).toThrow(ExtensionApiError)
    expect(() => api!.settings.get()).toThrow(/api\.settings\.in\(spaceId\)/)
    await expect(api!.settings.patch({ word: '丙' })).rejects.toThrow(ExtensionApiError)
    expect([api!.settings.in('default').get(), api!.settings.in('work').get()]).toEqual([{ word: '甲' }, { word: '乙' }])

    const home = await b.sessions.create({})
    const work = await b.sessions.create({ spaceId: 'work' })
    const wordIn = (task: Awaited<ReturnType<typeof b.sessions.task>>) => task.memory.system.find((segment) => segment.id === 'spaced-word')?.text
    expect([wordIn(await b.sessions.task(home.id)), wordIn(await b.sessions.task(work.id))]).toEqual(['词:甲', '词:乙'])
    expect((await b.sessions.task(work.id)).identity.spaceId).toBe('work')
    for (const session of [work, home]) {
      await session.send({ text: '!tool space_word {}' })
      await session.idle()
    }
    expect(toolSeen).toEqual(['work/work:乙', 'default/default:甲'])
  })

  it('in(spaceId).onChange 只收那个空间的变化,api.settings.onChange 收所有空间、第三个参数是哪个空间;全局节 get() 照常,in(任何空间) 读到同一份', async () => {
    let spaced: ExtensionApi | null = null
    let plain: ExtensionApi | null = null
    const b = await assemble([
      ext('spaced', (extensionApi) => { spaced = extensionApi }, { settings: wordSettings }),
      ext('plain', (extensionApi) => { plain = extensionApi }, { settings: { version: 1, schema: z.object({ theme: z.string().default('暖纸') }) } }),
    ])
    await b.spaces.create({ id: 'work', name: '工作' })
    const onlyWork: unknown[] = []
    const all: unknown[] = []
    spaced!.settings.in('work').onChange((value, keys) => onlyWork.push([value, keys]))
    spaced!.settings.onChange((value, keys, spaceId) => all.push([spaceId, value]))
    await spaced!.settings.in('default').patch({ word: '甲' })
    await spaced!.settings.in('work').patch({ word: '乙' })
    expect(onlyWork).toEqual([[{ word: '乙' }, ['word']]])
    expect(all).toEqual([['default', { word: '甲' }], ['work', { word: '乙' }]])

    const plainSeen: unknown[] = []
    plain!.settings.in('work').onChange((value) => plainSeen.push(value))
    await plain!.settings.patch({ theme: '暗' })
    expect([plain!.settings.get(), plain!.settings.in('work').get(), plain!.settings.in('default').get()]).toEqual([{ theme: '暗' }, { theme: '暗' }, { theme: '暗' }])
    expect(plainSeen).toEqual([{ theme: '暗' }])
    expect(() => spaced!.settings.in('ghost').get()).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
  })

  it('api.models.complete:给 sessionId 用那个会话的空间(阶段上下文 ctx.spaceId 跟着走),再给不同的 spaceId 抛;不在会话里要给 spaceId,不给抛', async () => {
    const seenSpaces: string[] = []
    let api: ExtensionApi | null = null
    const b = await assemble([fakeProviderExtension, ext('aux', (extensionApi) => {
      api = extensionApi
      extensionApi.stages.observe('request.after', (_request, ctx) => { seenSpaces.push(ctx.spaceId) })
    })])
    await b.spaces.create({ id: 'work', name: '工作' })
    const work = await b.sessions.create({ spaceId: 'work' })
    const ask = { purpose: 'probe', messages: [{ id: 'm', role: 'user' as const, content: [{ kind: 'text' as const, text: '你好' }] }] }
    await api!.models.complete({ ...ask, sessionId: work.id })
    await api!.models.complete({ ...ask, providerId: 'fake', modelId: 'fake-1', spaceId: 'work' })
    await expect(api!.models.complete({ ...ask, sessionId: work.id, spaceId: 'default' })).rejects.toThrow(ExtensionApiError)
    await expect(api!.models.complete({ ...ask, providerId: 'fake', modelId: 'fake-1' })).rejects.toThrow(/spaceId/)
    await b.host.settled()
    expect(seenSpaces).toEqual(['work', 'work'])
  })
})
