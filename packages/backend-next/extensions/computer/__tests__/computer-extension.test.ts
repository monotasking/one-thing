import { promises as fs } from 'node:fs'
import { Client, Transport } from '@onething/client-next/client-next'
import { computerContract } from '@onething/contract/computer'
import { afterEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import type { ComputerAction, ComputerAppState, ComputerDriver, ComputerDriverProvider } from '../computer-driver.js'
import { createComputerExtension } from '../computer-extension.js'
import { COMPUTER_ACT_EFFECT, COMPUTER_CONSEQUENTIAL_EFFECT, COMPUTER_VIEW_EFFECT } from '../computer-operator.js'

const STATE: ComputerAppState = { elements: [
  { index: 1, role: 'AXTextArea', label: '输入框', secure: false, depth: 0 },
  { index: 2, role: 'AXButton', label: '发送', secure: false, depth: 0 },
  { index: 3, role: 'AXButton', label: '表情', secure: false, depth: 0 },
  { index: 4, role: 'AXButton', label: '图片', secure: false, depth: 0 },
  { index: 5, role: 'AXButton', label: '文件', secure: false, depth: 0 },
] }

class FakeDriver implements ComputerDriver {
  readonly acted: ComputerAction[] = []
  constructor(private readonly state: ComputerAppState = STATE) {}
  listApps() { return Promise.resolve([{ name: 'Notes', bundleId: 'com.apple.Notes', running: true }]) }
  look() { return Promise.resolve(this.state) }
  act(_call: unknown, action: ComputerAction) { this.acted.push(action); return Promise.resolve(this.state) }
  close() { return Promise.resolve() }
}

const driver = new FakeDriver()
const provider: ComputerDriverProvider = { id: 'fake', name: '假驱动', priority: 1, detect: () => Promise.resolve({ available: true, reason: null }), create: () => driver }

interface TimerProbe extends Record<string, unknown> { send(sessionId: string, text: string): Promise<unknown> }
const fakeTimer = defineExtension({
  manifest: { id: 'timer', name: '假定时任务', version: '0', description: '测试用:以 ext:timer 的身份往会话里发一条消息' },
  activate(api: ExtensionApi): TimerProbe { return { send: (sessionId, text) => api.sessions.send(sessionId, text) } },
})

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
  driver.acted.length = 0
})

type Session = Awaited<ReturnType<World['sessions']['create']>>

async function open(): Promise<World> {
  world = await buildWorld({ extensions: [createComputerExtension(() => [provider]), fakeTimer, agentExtension] })
  return world
}

function script(w: World, command: string): void {
  w.fake.script([{ toolCalls: [{ id: `c${w.fake.requests.length}`, name: 'bash', args: { desc: '操控电脑', command } }] }, { parts: [{ kind: 'text', text: '好了' }] }])
}

function lastTool(session: Session): string {
  const replies = session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
  const parts = replies.flatMap((reply) => reply.parts).flatMap((p) => (p.kind === 'tool' ? [p.result !== undefined && 'text' in p.result ? String(p.result.text) : ''] : []))
  return parts.at(-1) ?? ''
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

describe('computer 扩展:bash 里的 computer 命令', () => {
  it('有 bash 的会话带环境块指着 SKILL.md;第一次看出卡,放行后结果是包成外部内容的元素表', async () => {
    const w = await open()
    const session = await w.sessions.create({ workdir: w.workdir })
    const block = session.task().memory.turn.find((one) => one.key === 'computer')?.text ?? ''
    const location = /<location>(.+)<\/location>/.exec(String(block))?.[1] ?? ''
    expect(await fs.readFile(location, 'utf8')).toContain('computer look Calculator')
    const chat = await w.sessions.create({})
    expect(chat.task().memory.turn.some((one) => one.key === 'computer')).toBe(false)

    script(w, 'computer look Notes')
    await session.send({ text: '看看备忘录' })
    await waitFor(() => w.permissions.pending(session.id).length === 1)
    const [card] = w.permissions.pending(session.id)
    expect([card?.effects, card?.title, card?.alwaysLabel]).toEqual([[COMPUTER_VIEW_EFFECT], '让模型查看 Notes', '以后不再问 Notes'])
    w.permissions.respond(session.id, card?.requestId ?? '', 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(lastTool(session)).toContain('<untrusted-content source="app:Notes">')
    expect(lastTool(session)).toContain('[2] AXButton "发送"')
  })

  it('没有可用驱动时(比如不在 Mac 上)不挂环境块,命令答用不了的原因', async () => {
    const off: ComputerDriverProvider = { ...provider, id: 'off', detect: () => Promise.resolve({ available: false, reason: '只在 macOS 上有' }) }
    const w = world = await buildWorld({ extensions: [createComputerExtension(() => [off]), agentExtension] })
    const session = await w.sessions.create({ workdir: w.workdir })
    expect(session.task().memory.turn.some((one) => one.key === 'computer')).toBe(false)
    script(w, 'computer look Notes')
    await session.send({ text: '看看' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(lastTool(session)).toContain('电脑操控现在用不了:没有可用的电脑操控驱动(假驱动:只在 macOS 上有)')
  })

  it('YOLO 下看与普通操作不问,按「发送」照样出卡且没有「以后不再问」;拒了驱动不动', async () => {
    const w = await open()
    const session = await w.sessions.create({ workdir: w.workdir, settings: { yolo: true } })
    script(w, 'computer look Notes && computer click Notes 3 && computer click Notes 2')
    await session.send({ text: '发出去' })
    await waitFor(() => w.permissions.pending(session.id).length === 1)
    const [card] = w.permissions.pending(session.id)
    expect([card?.effects, card?.alwaysLabel]).toEqual([[COMPUTER_CONSEQUENTIAL_EFFECT], null])
    expect(card?.title).toContain('点「发送」')
    expect(driver.acted).toHaveLength(1)
    w.permissions.respond(session.id, card?.requestId ?? '', 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(driver.acted).toHaveLength(1)
    expect(lastTool(session)).toContain('用户没有放行')
  })

  it('定时任务发来的那一轮:卡等 2 分钟没人答按拒绝,结果写明哪一步没做;租约在这一轮结束时还', async () => {
    const w = await open()
    const session = await w.sessions.create({ workdir: w.workdir })
    script(w, 'computer click Notes 3')
    await (w.host.exportsOf('timer') as TimerProbe).send(session.id, '每天九点整理备忘录')
    await waitFor(() => w.permissions.pending(session.id).length === 1)
    expect(w.permissions.pending(session.id)[0]?.effects).toEqual([COMPUTER_ACT_EFFECT])
    await new Promise((resolve) => setTimeout(resolve, 50))
    w.clock.advance(119_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(w.permissions.pending(session.id)).toHaveLength(1)
    w.clock.advance(1_000)
    expect((await session.idle())?.outcome).toBe('completed')
    expect(lastTool(session)).toContain('定时任务里没人答卡,2 分钟后按拒绝处理;这一步没有做:computer click Notes')
    expect(driver.acted).toEqual([])
  })

  it('操控 onething 自己:自己的卡答完了照常动手;每一步的截图挂在结果上只给卡看,不交给模型', async () => {
    const shot = { bytes: new Uint8Array([137, 80, 78, 71]), mime: 'image/png', width: 10, height: 10, pointsPerPixel: 1, origin: { x: 0, y: 0 } }
    const seeing = new FakeDriver({ ...STATE, screenshot: shot })
    const w = world = await buildWorld({ extensions: [createComputerExtension(() => [{ ...provider, id: 'seeing', create: () => seeing }]), agentExtension] })
    const session = await w.sessions.create({ workdir: w.workdir })
    script(w, 'computer look onething && computer click onething 3')
    await session.send({ text: '点一下表情' })
    for (const effect of [COMPUTER_VIEW_EFFECT, COMPUTER_ACT_EFFECT]) {
      await waitFor(() => w.permissions.pending(session.id).length === 1)
      const [card] = w.permissions.pending(session.id)
      expect(card?.effects).toEqual([effect])
      w.permissions.respond(session.id, card?.requestId ?? '', 'allow')
    }
    expect((await session.idle())?.outcome).toBe('completed')
    expect(seeing.acted).toHaveLength(1)
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    const part = reply?.parts.find((p) => p.kind === 'tool')
    const result = part?.kind === 'tool' ? part.result : undefined
    expect(result !== undefined && 'text' in result ? result.media?.map((m) => [m.name, m.cardOnly]) : null).toEqual([['电脑操控截图', true], ['电脑操控截图', true]])
    const sent = w.fake.requests.at(-1)!.messages.flatMap((m) => m.content).find((p) => p.kind === 'tool_result')
    expect(sent?.kind === 'tool_result' ? sent.media : 'none').toBeUndefined()
  })

  it('设置页的两只查询:状态里 auto 选中可用的那家;权限问此刻会用的驱动,驱动自己管权限时两项为 null', async () => {
    const asking: ComputerDriverProvider = { ...provider, id: 'asking', name: '会答权限的', priority: 5, create: () => Object.assign(new FakeDriver(), { permissions: () => Promise.resolve({ grantee: 'Fake.app', accessibility: true, screenRecording: false }) }) }
    const missing: ComputerDriverProvider = { ...provider, id: 'missing', name: '没装的', priority: 9, detect: () => Promise.resolve({ available: false, reason: '没装' }) }
    const w = world = await buildWorld({ http: true, extensions: [createComputerExtension(() => [missing, asking, provider]), agentExtension] })
    const api = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(computerContract)
    const { status } = await api.queries.status({})
    expect([status.driver, status.drivers.map((d) => [d.id, d.available])]).toEqual(['auto', [['missing', false], ['asking', true], ['fake', true]]])
    expect((await api.queries.permissions({})).permissions).toEqual({ driver: 'asking', driverName: '会答权限的', grantee: 'Fake.app', accessibility: true, screenRecording: false, background: null, problem: null, canRequest: false })
    await w.settings.patch('computer', { driver: 'fake' })
    expect((await api.queries.permissions({})).permissions).toEqual({ driver: 'fake', driverName: '假驱动', grantee: null, accessibility: null, screenRecording: null, background: null, problem: null, canRequest: false })
    await w.settings.patch('computer', { driver: 'missing' })
    expect((await api.queries.permissions({})).permissions).toBeNull()
  })

  it('「请求授权」走驱动的 requestPermissions:canRequest 为真,答的是请求之后的两项', async () => {
    const asked: string[] = []
    const requesting: ComputerDriverProvider = {
      ...provider,
      id: 'requesting',
      name: '会请求授权的',
      priority: 5,
      create: () => Object.assign(new FakeDriver(), {
        permissions: () => (asked.push('read'), Promise.resolve({ grantee: 'onething', accessibility: false, screenRecording: false })),
        requestPermissions: () => (asked.push('request'), Promise.resolve({ grantee: 'onething', accessibility: true, screenRecording: false })),
      }),
    }
    const w = world = await buildWorld({ http: true, extensions: [createComputerExtension(() => [requesting]), agentExtension] })
    const api = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(computerContract)
    expect((await api.queries.permissions({})).permissions).toMatchObject({ canRequest: true, accessibility: false })
    expect((await api.commands.requestPermissions({})).permissions).toMatchObject({ driver: 'requesting', canRequest: true, accessibility: true, screenRecording: false })
    expect(asked).toEqual(['read', 'request'])
  })

  it('小窗口那两只查询:每一步之后 activity 答最近那一步,frame 按编号取回那张截图;状态带 miniWindow', async () => {
    const shot = { bytes: new Uint8Array([9, 8]), mime: 'image/png', width: 200, height: 100, pointsPerPixel: 1, origin: { x: 0, y: 0 } }
    const shooting = new FakeDriver({ elements: STATE.elements.map((e) => ({ ...e, frame: { x: 10, y: 20, width: 30, height: 10 } })), screenshot: shot })
    const w = world = await buildWorld({ http: true, extensions: [createComputerExtension(() => [{ ...provider, create: () => shooting }]), agentExtension] })
    const api = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(computerContract)
    expect((await api.queries.activity({})).activity).toBeNull()
    const session = await w.sessions.create({ workdir: w.workdir, settings: { yolo: true } })
    script(w, 'computer look Notes && computer click Notes 3')
    await session.send({ text: '点一下' })
    expect((await session.idle())?.outcome).toBe('completed')
    const { activity } = await api.queries.activity({})
    expect(activity).toMatchObject({ sessionId: session.id, app: 'Notes', phase: 'after', action: 'click', text: '点「表情」', point: { x: 25, y: 25 }, box: { x: 10, y: 20, width: 30, height: 10 } })
    expect((await api.queries.frame({ id: activity!.frame! })).frame).toMatchObject({ mime: 'image/png', data: Buffer.from([9, 8]).toString('base64'), width: 200 })
    expect((await api.queries.frame({ id: 999 })).frame).toBeNull()
    expect((await api.queries.status({})).status.miniWindow).toBe(true)
  })

  it('只能看的驱动:look 照常,动作在出「操作」卡之前就拒,驱动不动', async () => {
    const looking = Object.assign(new FakeDriver(), { canAct: false })
    const lookOnly: ComputerDriverProvider = { ...provider, id: 'look-only', create: () => looking }
    const w = world = await buildWorld({ extensions: [createComputerExtension(() => [lookOnly]), agentExtension] })
    const session = await w.sessions.create({ workdir: w.workdir, settings: { yolo: true } })
    script(w, 'computer look Notes && computer click Notes 3')
    await session.send({ text: '点一下' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(w.permissions.pending(session.id)).toHaveLength(0)
    expect(looking.acted).toHaveLength(0)
    expect(lastTool(session)).toContain('只能看,不能在 Notes 里点击或输入')
  })
})
