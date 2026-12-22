import { promises as fs } from 'node:fs'
import path from 'node:path'
import { vi } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import type { SessionCard } from '@onething/contract/session'
import type { ModelMessage } from '@onething/contract/stages'
import { wechatContract, type WechatStatus } from '@onething/contract/wechat'
import { createStderrLogger } from '@onething/backend-next/logging'
import { buildWorld, type World, type WorldOptions } from '../../../session/__tests__/session-world.js'
import { WECHAT_STATUS_SIGNAL } from '../wechat-bot.js'
import { WECHAT_CHANNEL } from '../wechat-conversations.js'
import { wechatExtension } from '../wechat-extension.js'
import { ILINK_BASE_ENV } from '../wechat-ilink.js'
import { startFakeIlink, type FakeIlink } from './wechat-fake-ilink.js'

export interface Rig {
  readonly w: World
  readonly fake: FakeIlink
  readonly wechat: ContractClient<typeof wechatContract>
  readonly signals: WechatStatus[]
  readonly logs: string[]
  say(...texts: string[]): void
}

export type RigOptions = Partial<WorldOptions> & { readonly keyring?: 'file' | 'none' }

const live: { world: World | null; ilink: FakeIlink | null } = { world: null, ilink: null }

export function keep(world: World): World {
  live.world = world
  return world
}

export async function disposeRig(): Promise<void> {
  await live.world?.dispose()
  live.world = null
  await live.ilink?.close()
  live.ilink = null
  vi.unstubAllEnvs()
}

export async function rig({ keyring, ...options }: RigOptions = {}): Promise<Rig> {
  const fake = live.ilink = await startFakeIlink()
  vi.stubEnv(ILINK_BASE_ENV, fake.base)
  if (keyring !== undefined) vi.stubEnv('ONETHING_NEXT_CREDENTIALS_KEYRING', keyring)
  const logs: string[] = []
  const w = keep(await buildWorld({ extensions: [wechatExtension], http: true, log: createStderrLogger('test', (line) => { logs.push(line) }), ...options }))
  const address = w.address!
  const signals: WechatStatus[] = []
  w.signals.on(WECHAT_STATUS_SIGNAL, (payload) => { signals.push(payload as WechatStatus) })
  const say = answerOnWechat(w)
  return { w, fake, wechat: new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(wechatContract), signals, logs, say }
}

export async function pump(w: World, condition: () => boolean | Promise<boolean>, { tick = 250, attempts = 400 } = {}): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    w.clock.advance(tick)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

export async function settle(ms = 120): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function loggedIn(r: Rig, settings: { enabled?: boolean; allowlist?: string[] } = { enabled: true, allowlist: ['wx-1'] }): Promise<void> {
  await r.w.settings.patch('wechat', settings)
  await r.wechat.commands.login({})
  r.fake.confirm()
  await pump(r.w, async () => (await r.wechat.queries.status({})).loggedIn)
  if (settings.enabled === true) await pump(r.w, async () => (await r.wechat.queries.status({})).polling)
}

export async function wechatCards(w: World, peerId?: string): Promise<SessionCard[]> {
  return w.sessions.cards({ channel: { id: WECHAT_CHANNEL, ...(peerId === undefined ? {} : { peerId }) } })
}

export async function wechatEvents(w: World): Promise<unknown[]> {
  return (await w.inbox.read()).flatMap((record) => (record.type === 'event/received' && record.data.source === 'ext:wechat' ? [record.data.payload] : []))
}

export function wechatLogs(logs: readonly string[]): string[] {
  return logs.filter((line) => (JSON.parse(line) as { ns: string }).ns.includes('wechat'))
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(entries.map((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : Promise.resolve([path.join(dir, entry.name)]))))
  return nested.flat()
}

export async function textsUnder(dir: string): Promise<ReadonlyArray<{ readonly file: string; readonly text: string }>> {
  for (;;) {
    const files = await filesUnder(dir)
    const texts = await Promise.all(files.map((file) => fs.readFile(file, 'utf8').then((text) => ({ file, text }), (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })))
    const complete = texts.filter((entry) => entry !== null)
    if (complete.length === files.length) return complete
  }
}

const isToolResult = (message: ModelMessage): boolean => message.content.some((part) => part.kind === 'tool_result')
const textOf = (message: ModelMessage): string => message.content.map((part) => (part.kind === 'text' ? part.text : '')).join('')

export function answerOnWechat(w: World): (...texts: string[]) => void {
  const queued: string[] = []
  w.fake.respond((request) => {
    const last = request.messages.at(-1)
    if (last === undefined || last.role !== 'user' || isToolResult(last)) return undefined
    if (!request.tools.some((tool) => tool.name === 'write')) return undefined
    const text = textOf(last)
    if (text.trimStart().startsWith('!')) return undefined
    const n = request.messages.filter((message) => message.role === 'user' && !isToolResult(message)).length
    return { toolCalls: [{ id: `wechat-say-${n}`, name: 'write', args: { path: '#微信', content: queued.shift() ?? `echo(${n}): ${text}` } }] }
  })
  return (...texts) => { queued.push(...texts) }
}
