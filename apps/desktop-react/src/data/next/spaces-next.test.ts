import type { ContractClient } from '@onething/client-next/client-next-client'
import type { SessionCard, SessionContract } from '@onething/contract/session'
import type { SpaceCard, SpacesContract } from '@onething/contract/spaces'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sessionBelongsToSpace } from '../../expose/projection'
import { currentSpaceId } from '../../workspace/current'
import { useWorkspaceStore } from '../../workspace/store'
import type { NextStream } from './next-stream'
import { NextSessionsBackend } from './session-list-next'
import { SPACE_REMOVE_INCOMPLETE } from '../spaces-port'
import { nextSpacesPort, spaceRecordsOf, syncNextSpaces } from './spaces-next'

/**
 * 空间兜底(S4-b 笔 3):壳记着的旧后端空间 id 不在新后端的 `spaces.list` 里时,「当前空间」落回新后端的缺省空间
 * `default`;旧后端那份记忆(persist 槽里的 `currentId`)一个字不改。
 */

const PERSIST_KEY = 'onething.workspace'
const LEGACY_SPACE = 'legacy-space-7f3a'

const card = (id: string, extra: Partial<SpaceCard> = {}): SpaceCard => ({ id, name: id, createdAt: 1, copiedFrom: null, deleting: false, ...extra })

function spacesApi(cards: SpaceCard[], gate?: Promise<void>): () => Promise<ContractClient<SpacesContract>> {
  return async () => ({
    queries: {
      list: async () => {
        await gate
        return cards
      },
    },
  }) as unknown as ContractClient<SpacesContract>
}

const persistedCurrentId = (): string | undefined => {
  const raw = localStorage.getItem(PERSIST_KEY)
  return raw ? (JSON.parse(raw) as { state?: { currentId?: string } }).state?.currentId : undefined
}

beforeEach(() => {
  localStorage.clear()
  useWorkspaceStore.getState().reset()
  useWorkspaceStore.setState({ currentId: LEGACY_SPACE })
})

afterEach(() => {
  useWorkspaceStore.getState().reset()
  localStorage.clear()
})

describe('spaceRecordsOf', () => {
  it('卡片换成工作区 store 的形;正在删的不算', () => {
    expect(spaceRecordsOf([card('default', { name: '默认空间', createdAt: 5 }), card('gone', { deleting: true }), card('s2')])).toEqual([
      { id: 'default', name: '默认空间', createdAt: 5 },
      { id: 's2', name: 's2', createdAt: 1 },
    ])
  })
})

describe('syncNextSpaces —— 当前空间落回新后端认得的那一个', () => {
  it('旧后端的空间 id 不在新清单里:落回 default;persist 槽里的 currentId 原样', async () => {
    expect(currentSpaceId()).toBe(LEGACY_SPACE)
    expect(persistedCurrentId()).toBe(LEGACY_SPACE)

    await syncNextSpaces(spacesApi([card('default'), card('s2')]))

    expect(currentSpaceId()).toBe('default')
    expect(useWorkspaceStore.getState().currentId).toBe(LEGACY_SPACE)
    expect(persistedCurrentId()).toBe(LEGACY_SPACE)
    expect(useWorkspaceStore.getState().status).toBe('ready')
  })

  it('记着的 id 在新清单里就照旧用它', async () => {
    useWorkspaceStore.setState({ currentId: 's2' })
    await syncNextSpaces(spacesApi([card('default'), card('s2')]))
    expect(currentSpaceId()).toBe('s2')
  })

  it('记着的空间在新后端正在删:同样落回 default', async () => {
    useWorkspaceStore.setState({ currentId: 's3' })
    await syncNextSpaces(spacesApi([card('default'), card('s3', { deleting: true })]))
    expect(currentSpaceId()).toBe('default')
    expect(useWorkspaceStore.getState().currentId).toBe('s3')
  })
})

describe('NextSessionsBackend —— 空间先就位,再交全库账', () => {
  const sessionCard = (id: string): SessionCard => ({
    id, kind: 'chat', spaceId: 'default', title: id, workdir: null, parentSessionId: null, ordinal: null, channel: null,
    providerId: null, modelId: null, pinned: false, archived: false, deleted: false, createdAt: 1, updatedAt: 2, lastSeq: 3,
  })
  const created: Array<{ spaceId?: string }> = []
  const sessionsApi = async () => ({
    queries: { list: async () => ({ items: [sessionCard('a'), sessionCard('b')], nextCursor: null }) },
    commands: {
      create: async (input: { spaceId?: string }) => {
        created.push(input)
        if (input.spaceId !== 'default') throw new Error(`SPACE_NOT_FOUND:${input.spaceId}`)
        return { id: 'new' }
      },
    },
  }) as unknown as ContractClient<SessionContract>
  const stream = (() => ({})) as unknown as () => NextStream

  it('全库账交出来那一刻,当前空间已经是 default:列表不按旧 id 筛成空,新建带的是 default', async () => {
    let release!: () => void
    const late = new Promise<void>((resolve) => { release = resolve })
    const backend = new NextSessionsBackend({ api: sessionsApi, stream, spaces: () => syncNextSpaces(spacesApi([card('default')], late)) })
    const fetching = backend.fetchSessions()
    await Promise.resolve()
    expect(currentSpaceId()).toBe(LEGACY_SPACE)
    release()
    const sessions = await fetching
    expect(currentSpaceId()).toBe('default')
    expect(sessions.filter((s) => sessionBelongsToSpace(s, currentSpaceId())).map((s) => s.id)).toEqual(['a', 'b'])
    expect(await backend.create({ spaceId: currentSpaceId(), projectId: null })).toEqual({ ok: true, sessionId: 'new' })
    expect(created.at(-1)?.spaceId).toBe('default')
    expect(persistedCurrentId()).toBe(LEGACY_SPACE)
  })

  it('空间清单读不到不挡列表,当前空间原样', async () => {
    const backend = new NextSessionsBackend({ api: sessionsApi, stream, spaces: async () => { throw new Error('boom') } })
    expect((await backend.fetchSessions()).map((s) => s.id)).toEqual(['a', 'b'])
    expect(currentSpaceId()).toBe(LEGACY_SPACE)
  })
})

describe('工作区端口的新后端那一套(10-26)', () => {
  function fakeSpaces(fail?: { code: string; message: string }) {
    const calls: Array<[string, unknown]> = []
    const api = {
      queries: { list: async () => [card('default', { name: '默认' }), card('gone', { deleting: true })] },
      commands: {
        create: async (input: unknown) => (calls.push(['create', input]), card('ws-new', { name: '新的', createdAt: 5 })),
        rename: async (input: unknown) => (calls.push(['rename', input]), card('ws-new', { name: '改了' })),
        delete: async (input: unknown) => {
          calls.push(['delete', input])
          if (fail) throw Object.assign(new Error(fail.message), { code: fail.code })
          return { deleted: true }
        },
      },
    } as unknown as ContractClient<SpacesContract>
    return { api: async () => api, calls }
  }

  it('自述能做的三件;列表去掉正在删的;建可带 copyFrom;改名只认名字', async () => {
    const fake = fakeSpaces()
    const port = nextSpacesPort(fake.api)
    expect(port.abilities).toEqual({ recolor: false, copyFrom: true, removeTakesSessions: true })
    expect(await port.list()).toEqual({ success: true, spaces: [{ id: 'default', name: '默认', createdAt: 1 }] })
    expect(await port.create({ name: '新的', copyFrom: 'default' })).toEqual({ success: true, space: { id: 'ws-new', name: '新的', createdAt: 5 } })
    expect(fake.calls[0]).toEqual(['create', { name: '新的', copyFrom: 'default' }])
    expect((await port.update({ id: 'ws-new', name: '改了' })).success).toBe(true)
    expect(fake.calls[1]).toEqual(['rename', { spaceId: 'ws-new', name: '改了' }])
    expect((await port.update({ id: 'ws-new', color: 'blue' })).success).toBe(false)
    expect(await port.remove('ws-new')).toEqual({ success: true, removed: true })
  })

  it('删除被拒的码对照成端口词表(缺省空间 / 不在了 / 没删完),原话照带', async () => {
    for (const [code, mapped] of [['DEFAULT_SPACE_UNDELETABLE', 'DEFAULT_SPACE'], ['SPACE_NOT_FOUND', 'NOT_FOUND'], ['SPACE_DELETE_INCOMPLETE', SPACE_REMOVE_INCOMPLETE], ['SPACE_DELETING', 'SPACE_DELETING']] as const) {
      const port = nextSpacesPort(fakeSpaces({ code, message: `原话 ${code}` }).api)
      expect(await port.remove('x')).toEqual({ success: false, error: `原话 ${code}`, code: mapped })
    }
  })
})
