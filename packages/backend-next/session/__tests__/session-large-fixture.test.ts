import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract, type SessionCard } from '@onething/contract/session'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { Storage } from '@onething/backend-next/storage'
import { assembleBackend, type Backend } from '../../backend.js'
import { costExtension } from '../../extensions/cost/cost-extension.js'
import { fakeProviderExtension } from '../../extensions/fake-provider/fake-provider-extension.js'
import { SessionIndex } from '../session-index.js'
import { SMALL_STORE, seedNextStore, verifyNextStore } from '../../../../apps/desktop-react/scripts/lib/seed-large-ledger-next.mjs'

let root: string
let store: string
let backend: Backend | null

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-large-fixture-'))
  store = path.join(root, 'store')
  backend = null
})

afterEach(async () => {
  await backend?.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('桌面门的新账本夹具', () => {
  it('后端打开夹具 store:索引与成本用量账原样接受、session.list 列出声称的卡数、session.get 折出声称的消息与工具调用', async () => {
    const seeded = seedNextStore(store, SMALL_STORE)
    const verified = verifyNextStore(store, seeded)
    expect(verified.ok).toBe(true)
    expect(seeded.large.bytes).toBeGreaterThanOrEqual(2 * 1024 * 1024)
    expect(seeded.large.blobs).toBe(2)
    expect(seeded.cards).toBeGreaterThan(30)

    const index = await SessionIndex.load(new Storage({ root: store, log: noopLogger }))
    /*
     * 夹具里的 `sessions-index.json` 是**旧版本**落盘的:2026-10-27 把索引版本升到 4
     * (加了 `lastUserMessageAt` 这一格),所以第一次 reconcile 必然整份重扫 ——
     * 那不是浪费,是「老行里没有这一格,只能从账本重算」。第二次才是 0。
     */
    expect(await index.reconcile()).toBeGreaterThan(0)
    expect(await index.reconcile()).toBe(0)

    const indexBefore = await fs.readFile(path.join(store, 'sessions-index.json'), 'utf8')
    const logLines: string[] = []
    backend = await assembleBackend({
      storeRoot: store, extensions: [fakeProviderExtension, costExtension], defaults: { providerId: 'fake', modelId: 'fake-1' },
      log: createStderrLogger('fixture', (line) => { logLines.push(line) }),
    })
    await backend.host.settled()
    expect(await fs.readFile(path.join(store, 'sessions-index.json'), 'utf8')).toBe(indexBefore)
    expect(logLines.filter((line) => line.includes('cost usage rebuilding'))).toEqual([])

    const address = backend.address()!
    const sessions = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(sessionContract)
    const cards: SessionCard[] = []
    let cursor: string | undefined
    do {
      const page = await sessions.queries.list({ limit: 200, ...(cursor === undefined ? {} : { cursor }) })
      cards.push(...page.items)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    expect(cards).toHaveLength(seeded.cards)
    expect(cards.slice(0, 2).map((card) => card.id)).toEqual([seeded.medium.sessionId, seeded.large.sessionId])
    expect(cards.filter((card) => card.kind === 'project')).toHaveLength(seeded.fillers.projects)
    expect(cards.filter((card) => card.parentSessionId !== null)).toHaveLength(seeded.fillers.threads)

    for (const claimed of [seeded.large, seeded.medium]) {
      const fold = await sessions.queries.get({ sessionId: claimed.sessionId })
      expect(fold.lastSeq).toBe(claimed.lastSeq)
      expect(fold.messages).toHaveLength(claimed.messages)
      expect(fold.messages.at(-1)?.id).toBe(claimed.lastMessageId)
      const tools = fold.messages.flatMap((m) => (m.role === 'assistant' ? m.parts.filter((p) => p.kind === 'tool') : []))
      expect(tools).toHaveLength(claimed.toolCalls)
      expect(tools.every((p) => p.kind === 'tool' && p.status === 'done' && p.ok === true)).toBe(true)
      expect(fold.messages.every((m) => m.role === 'user' || m.status === 'completed')).toBe(true)
    }
  })
})
