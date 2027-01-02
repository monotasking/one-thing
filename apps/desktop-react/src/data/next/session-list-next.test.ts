import type { SealedSessionRecord } from '@onething/contract/session-records'
import { ContractError } from '@onething/contract/contract-define'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '../../expose/types'
import type { SessionsPushTarget } from '../sessions-backend'
import { judgeRecord, NextSessionsBackend, type NextSessionsDeps } from './session-list-next'
import { useNewSessionModels } from './model-defaults-next'


function summary(id: string, updatedAt = 100): SessionSummary {
  return {
    id, title: id, kind: 'chat', isPinned: false, roomId: null, projectId: null, preview: '', digest: null,
    messageCount: null, updatedAt, model: null, provider: null, agentId: null, workspaceId: 'default',
  }
}

function target(ledger: SessionSummary[]) {
  let current = ledger
  const t: SessionsPushTarget = {
    ledger: () => current,
    scheduleRefresh: vi.fn(),
    patchLedger: vi.fn((next) => {
      current = [...next(current)]
    }),
    invalidateMessages: vi.fn(),
    invalidateMarkers: vi.fn(),
    invalidateChapters: vi.fn(),
    removeSessions: vi.fn(),
  }
  return { t, now: () => current }
}

const rec = (type: string, time = 500): SealedSessionRecord => ({ seq: 1, time, type, data: {} }) as SealedSessionRecord

describe('judgeRecord', () => {
  it('session/deleted → removeSessions(那一条),不重拉', () => {
    const { t } = target([summary('a')])
    judgeRecord(t, 'a', rec('session/deleted'))
    expect(t.removeSessions).toHaveBeenCalledWith(new Set(['a']))
    expect(t.scheduleRefresh).not.toHaveBeenCalled()
  })

  it('全库账上没有这条会话 → 整表重拉(有人新建了)', () => {
    const { t } = target([summary('a')])
    judgeRecord(t, 'b', rec('message/user'))
    expect(t.scheduleRefresh).toHaveBeenCalledTimes(1)
  })

  it('建 / 改名 / 置顶这类改卡片的记录 → 整表重拉', () => {
    for (const type of ['session/created', 'session/renamed', 'session/pinned']) {
      const { t } = target([summary('a')])
      judgeRecord(t, 'a', rec(type))
      expect(t.scheduleRefresh).toHaveBeenCalledTimes(1)
    }
  })

  it('一轮的开头与收场把时间抬到记录时刻;抬不动就原样返回', () => {
    const { t, now } = target([summary('a', 100), summary('b', 100)])
    judgeRecord(t, 'a', rec('message/user', 900))
    expect(now().find((s) => s.id === 'a')?.updatedAt).toBe(900)
    expect(now().find((s) => s.id === 'b')?.updatedAt).toBe(100)
    const before = now()
    judgeRecord(t, 'a', rec('run/end', 800))
    expect(now()).toEqual(before)
    expect(t.scheduleRefresh).not.toHaveBeenCalled()
  })

  it('其余记录(在飞的请求、块落账)不管', () => {
    const { t } = target([summary('a')])
    judgeRecord(t, 'a', rec('part/end'))
    expect(t.scheduleRefresh).not.toHaveBeenCalled()
    expect(t.patchLedger).not.toHaveBeenCalled()
    expect(t.removeSessions).not.toHaveBeenCalled()
  })
})

describe('judgeRecord · 就地先落一格(S4-b 笔 5)', () => {
  it('不认识的 session/created:先折出一行落进全库账(工作目录归成项目),再整表重拉', () => {
    const { t, now } = target([summary('a')])
    judgeRecord(t, 'n', { seq: 1, time: 700, type: 'session/created', data: { kind: 'coding', spaceId: 'default', workdir: '/w/x/', title: '新' } } as SealedSessionRecord)
    const added = now().find((s) => s.id === 'n')
    expect(added).toMatchObject({ title: '新', projectId: '/w/x', updatedAt: 700, workspaceId: 'default' })
    expect(t.scheduleRefresh).toHaveBeenCalledTimes(1)
  })

  it('认识的改名 / 置顶 / 换目录就地改那一格;字段不对的记录原样返回', () => {
    const { t, now } = target([summary('a')])
    judgeRecord(t, 'a', { seq: 2, time: 800, type: 'session/renamed', data: { title: '改过', by: 'user' } } as SealedSessionRecord)
    judgeRecord(t, 'a', { seq: 3, time: 801, type: 'session/pinned', data: { pinned: true } } as SealedSessionRecord)
    judgeRecord(t, 'a', { seq: 4, time: 802, type: 'session/configured', data: { set: { workdir: '/v/' }, by: 'user' } } as SealedSessionRecord)
    expect(now()[0]).toMatchObject({ title: '改过', isPinned: true, projectId: '/v' })
    const before = now()
    judgeRecord(t, 'a', rec('session/renamed'))
    const patch = vi.mocked(t.patchLedger).mock.calls.at(-1)?.[0]
    expect(patch?.(before)).toBe(before)
  })

  it('没有标题的会话收到第一句话:当场算标题在起,不等整表刷新;起好了当场收掉', () => {
    const { t, now } = target([{ ...summary('a', 900), title: '' }, summary('b', 900)])
    judgeRecord(t, 'a', rec('message/user', 500))
    judgeRecord(t, 'b', rec('message/user', 500))
    expect(now()[0]).toMatchObject({ titlePending: true, updatedAt: 900 })
    expect(now()[1].titlePending).toBeUndefined()
    judgeRecord(t, 'a', { seq: 2, time: 950, type: 'session/renamed', data: { title: '导出乱码', by: 'ext:auto-title' } } as SealedSessionRecord)
    expect(now()[0].title).toBe('导出乱码')
    expect(now()[0].titlePending).toBeUndefined()
  })
})

describe('NextSessionsBackend.create —— 建哪一种(10-25 方案一「在某目录开项目」)', () => {
  function backendWith(create: ReturnType<typeof vi.fn>) {
    const api = { commands: { create } } as unknown as Awaited<ReturnType<NextSessionsDeps['api']>>
    return new NextSessionsBackend({ api: async () => api, stream: () => { throw new Error('这几条用例不订推送') } })
  }

  it('不说哪一种:只带空间与工作目录(后端的缺省)', async () => {
    const create = vi.fn(async () => ({ id: 'n1' }))
    expect(await backendWith(create).create({ spaceId: 'default', projectId: '/w' })).toEqual({ ok: true, sessionId: 'n1' })
    expect(create).toHaveBeenCalledWith({ spaceId: 'default', workdir: '/w' })
  })

  it('sessionKind: project → 带上 kind: project', async () => {
    const create = vi.fn(async () => ({ id: 'p1' }))
    await backendWith(create).create({ spaceId: 'default', projectId: '/w', sessionKind: 'project' })
    expect(create).toHaveBeenCalledWith({ spaceId: 'default', workdir: '/w', kind: 'project' })
  })

  it('建好之后先跑完 afterCreate(草稿态切过的权限开关在那里兑现)再交出 id', async () => {
    const order: string[] = []
    const create = vi.fn(async () => {
      order.push('create')
      return { id: 'n3' }
    })
    const api = { commands: { create } } as unknown as Awaited<ReturnType<NextSessionsDeps['api']>>
    const backend = new NextSessionsBackend({
      api: async () => api,
      stream: () => { throw new Error('这几条用例不订推送') },
      afterCreate: async (sessionId) => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        order.push(`after:${sessionId}`)
      },
    })
    const outcome = await backend.create({ spaceId: 'default', projectId: null })
    order.push('returned')
    expect(outcome).toEqual({ ok: true, sessionId: 'n3' })
    expect(order).toEqual(['create', 'after:n3', 'returned'])
  })
})

describe('NextSessionsBackend.create —— 新会话用这个工作区挑过的那一型(S4-c)', () => {
  function backendWith(create: ReturnType<typeof vi.fn>) {
    const api = { commands: { create } } as unknown as Awaited<ReturnType<NextSessionsDeps['api']>>
    return new NextSessionsBackend({ api: async () => api, stream: () => { throw new Error('这几条用例不订推送') } })
  }
  afterEach(() => {
    useNewSessionModels.setState({ bySpace: {} })
  })

  it('挑过:带上 settings.model;别的工作区挑的不带', async () => {
    useNewSessionModels.getState().remember('work', { providerId: 'openai', modelId: 'gpt-5.5' })
    const create = vi.fn(async () => ({ id: 'n1' }))
    await backendWith(create).create({ spaceId: 'work', projectId: null })
    expect(create).toHaveBeenCalledWith({ spaceId: 'work', settings: { model: { providerId: 'openai', modelId: 'gpt-5.5' } } })
    await backendWith(create).create({ spaceId: 'default', projectId: null })
    expect(create).toHaveBeenLastCalledWith({ spaceId: 'default' })
  })

  it('后端不认那一型(MODEL_NOT_FOUND):忘掉它、不带模型再建一次', async () => {
    useNewSessionModels.getState().remember('default', { providerId: 'gone', modelId: 'x' })
    const create = vi.fn(async (input: { settings?: object }) => {
      if (input.settings) throw new ContractError('MODEL_NOT_FOUND', '没有这一型')
      return { id: 'n2' }
    })
    expect(await backendWith(create).create({ spaceId: 'default', projectId: null })).toEqual({ ok: true, sessionId: 'n2' })
    expect(create).toHaveBeenLastCalledWith({ spaceId: 'default' })
    expect(useNewSessionModels.getState().bySpace.default).toBeUndefined()
  })
})
