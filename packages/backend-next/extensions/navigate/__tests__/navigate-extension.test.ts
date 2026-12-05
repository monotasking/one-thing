import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { navigateContract, type NavigateCurrent } from '@onething/contract/navigate'
import { systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { assembleBackend, type Backend } from '../../../backend.js'
import { NavigateDesk } from '../navigate-desk.js'
import { navigateExtension } from '../navigate-extension.js'

/**
 * `navigate` 扩展(2026-12-02):壳的在线表、事实缓存、以及 `back` / `forward` 那条
 * 一次往返。壳是**假的** —— 一个 clientId + 一条 SSE 订阅,收到 `navigate.requested`
 * 就自己 `report`;量的全是契约面(命令 / 查询 / 信号 / 错误码),不碰真窗口。
 */

let root: string
let backend: Backend
let transport: Transport

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-navigate-'))
  backend = await assembleBackend({
    storeRoot: path.join(root, 'store'),
    extensions: [navigateExtension],
    defaults: { providerId: 'fake', modelId: 'fake-1' },
    toolScratchRoot: path.join(root, 'scratch'),
    http: {},
  })
  const address = backend.address()
  if (address === null) throw new Error('后端没在听')
  transport = new Transport({ baseUrl: address.baseUrl, token: address.token })
})

afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const nav = () => new Client(transport).of(navigateContract)

const factsOf = (clientId: string, patch: Partial<NavigateCurrent> = {}): NavigateCurrent => ({
  clientId,
  region: 'center',
  leafId: 'leaf-1',
  target: 'session:abc',
  kind: 'session',
  title: '一条会话',
  canBack: true,
  canForward: false,
  at: 1_000,
  ...patch,
})

interface Frame {
  readonly name: string
  readonly payload: Record<string, unknown>
}

async function watch(): Promise<{ frames: Frame[]; stop(): Promise<void> }> {
  const controller = new AbortController()
  const frames: Frame[] = []
  let markReady = (): void => undefined
  const readied = new Promise<void>((resolve) => { markReady = resolve })
  const pump = (async () => {
    for await (const frame of transport.stream({ signal: controller.signal })) {
      if (frame.kind === 'ready') markReady()
      if (frame.kind === 'signal' && frame.name.startsWith('navigate.')) {
        frames.push({ name: frame.name, payload: frame.payload as Record<string, unknown> })
      }
    }
  })().catch(() => { markReady() })
  await readied
  return { frames, stop: async () => { controller.abort(); await pump } }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function waitFor<T>(label: string, read: () => T | undefined, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = read()
    if (value !== undefined) return value
    await sleep(10)
  }
  throw new Error(`超时等待 ${label}`)
}

describe('报到 / 事实 / 读当前', () => {
  it('hello 之后 facts 能读回 current 与 clients,并且作为信号转发给别的读者', async () => {
    const stream = await watch()
    expect(await nav().commands.hello({ clientId: 'c1', name: 'desktop', capabilities: ['back', 'forward'] })).toEqual({ online: 1 })
    expect(await nav().commands.facts(factsOf('c1'))).toEqual({ ok: true })

    expect(await nav().queries.current({})).toMatchObject({ clientId: 'c1', target: 'session:abc', kind: 'session', title: '一条会话', canBack: true })
    expect((await nav().queries.clients({})).items).toEqual([
      { clientId: 'c1', name: 'desktop', capabilities: ['back', 'forward'], online: true, lastSeenAt: expect.any(Number) },
    ])
    const forwarded = await waitFor('navigate.facts', () => stream.frames.find((f) => f.name === 'navigate.facts'))
    expect(forwarded.payload).toMatchObject({ clientId: 'c1', target: 'session:abc' })
    await stream.stop()
  })

  it('bye 之后 current 答 NAVIGATE_NO_SHELL(它已经下线了)', async () => {
    await nav().commands.hello({ clientId: 'c1', name: 'desktop', capabilities: [] })
    await nav().commands.facts(factsOf('c1'))
    await nav().commands.bye({ clientId: 'c1' })
    await expect(nav().queries.current({})).rejects.toMatchObject({ code: 'NAVIGATE_NO_SHELL' })
    expect((await nav().queries.clients({})).items[0]).toMatchObject({ clientId: 'c1', online: false })
  })
})

describe('back / forward:一次往返', () => {
  it('壳收到 requested → report 回来 → 命令答 navigated,落点是壳说的地方', async () => {
    const stream = await watch()
    await nav().commands.hello({ clientId: 'c1', name: 'desktop', capabilities: ['back'] })
    await nav().commands.facts(factsOf('c1'))

    const pending = nav().commands.back({})
    const requested = await waitFor('navigate.requested', () =>
      stream.frames.find((f) => f.name === 'navigate.requested') as Frame | undefined,
    )
    expect(requested.payload).toMatchObject({ clientId: 'c1', goal: 'back' })

    expect(await nav().commands.report({
      clientId: 'c1',
      requestId: String(requested.payload.requestId),
      outcome: 'navigated',
      reason: null,
      detail: null,
      target: 'session:previous',
    })).toEqual({ accepted: true })

    expect(await pending).toMatchObject({ outcome: 'navigated', target: 'session:previous' })
    await stream.stop()
  })

  it('那一头没有可去的地方 = outcome absent(不是错误)', async () => {
    const stream = await watch()
    await nav().commands.hello({ clientId: 'c1', name: 'desktop', capabilities: [] })
    const pending = nav().commands.forward({ clientId: 'c1' })
    const requested = await waitFor('navigate.requested', () =>
      stream.frames.find((f) => f.name === 'navigate.requested') as Frame | undefined,
    )
    await nav().commands.report({
      clientId: 'c1',
      requestId: String(requested.payload.requestId),
      outcome: 'absent',
      reason: null,
      detail: null,
      target: null,
    })
    expect(await pending).toMatchObject({ outcome: 'absent', target: null })
    await stream.stop()
  })

  it('迟到 / 张冠李戴的回执答 accepted false,不报错', async () => {
    expect(await nav().commands.report({
      clientId: 'c9',
      requestId: 'nav-404',
      outcome: 'navigated',
      reason: null,
      detail: null,
      target: null,
    })).toEqual({ accepted: false })
  })

  it('没有壳答 NAVIGATE_NO_SHELL;壳在等的时候 bye 掉 → 也是 NO_SHELL', async () => {
    await expect(nav().commands.back({})).rejects.toMatchObject({ code: 'NAVIGATE_NO_SHELL' })

    await nav().commands.hello({ clientId: 'c1', name: 'desktop', capabilities: [] })
    const pending = nav().commands.back({})
    await nav().commands.bye({ clientId: 'c1' })
    await expect(pending).rejects.toMatchObject({ code: 'NAVIGATE_NO_SHELL' })
  })

  it('两台壳又没点名答 NAVIGATE_AMBIGUOUS;点名就用那一台', async () => {
    await nav().commands.hello({ clientId: 'c1', name: 'desktop', capabilities: [] })
    await nav().commands.hello({ clientId: 'c2', name: 'other', capabilities: [] })
    await expect(nav().commands.back({})).rejects.toMatchObject({ code: 'NAVIGATE_AMBIGUOUS' })
    await expect(nav().commands.back({ clientId: 'c3' })).rejects.toMatchObject({ code: 'NO_SUCH_CLIENT' })
  })
})

describe('超时(直接驱动 desk,不真等 3 秒)', () => {
  it('壳连着但不回执 → NAVIGATE_TIMEOUT,发出过一条 requested', async () => {
    const emitted: Array<{ name: string; payload: unknown }> = []
    const desk = new NavigateDesk({
      clock: systemClock,
      log: noopLogger,
      emit: (name, payload) => emitted.push({ name, payload }),
      timeoutMs: 30,
    })
    desk.hello({ clientId: 'c1', name: 'desktop', capabilities: [] })
    await expect(desk.ask('back', 'c1')).rejects.toMatchObject({ code: 'NAVIGATE_TIMEOUT' })
    expect(emitted.filter((e) => e.name === 'navigate.requested')).toHaveLength(1)
    desk.dispose()
  })
})
