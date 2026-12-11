import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionLifecycleEvent } from '@onething/backend-client/events/session-lifecycle'
import { configureSessionsPort } from './sessions-port'
import type { SessionsPort } from './sessions-port'
import { useExposeStore } from '../expose/store'
import { openSessionIds } from '../expose/components/__fixtures__/open-sessions'
import { sessionAlive } from '../content/session-projection'
import { sessionRefOf } from '../content/session-ref'
import { useWorkbenchStore } from '../workbench/store'
import { initialExposeState } from '../expose/transitions'
import { applyScope } from '../expose/list-model'
import type { ProjectScope } from '../expose/types'
import {
  chaptersQuery,
  CREATE_KEY,
  markersQuery,
  messagesQuery,
  REFRESH_THROTTLE_MS,
  deleteKey,
  renameKey,
  sessionMutation,
  pinKey,
  sessionsQuery,
  useSessionsSource,
  workdirKey,
} from './sessions-source'
import { AGENT_SESSION_META, NOW, ONETHING_DIR, SESSION_META } from './__fixtures__/sessions'


const LISTED_IDS = SESSION_META.map((m) => m.id)
const LISTED = LISTED_IDS.length

let listMeta: ReturnType<typeof vi.fn>
let getSegments: ReturnType<typeof vi.fn>
let getMessagesPage: ReturnType<typeof vi.fn>
let getUserMarkers: ReturnType<typeof vi.fn>
let create: ReturnType<typeof vi.fn>
let updateWorkingDirectory: ReturnType<typeof vi.fn>
let updatePin: ReturnType<typeof vi.fn>
let rename: ReturnType<typeof vi.fn>
let remove: ReturnType<typeof vi.fn>
let emit: ((envelope: SessionEventEnvelope) => void) | undefined
let emitLifecycle: ((event: SessionLifecycleEvent) => void) | undefined
let unsubscribed = 0

function cached(id: string): { chapters: boolean; messages: boolean; markers: boolean } {
  const has = (fam: typeof chaptersQuery | typeof messagesQuery | typeof markersQuery): boolean =>
    fam.keys().includes(id) && fam.get(id).get().data !== undefined
  return { chapters: has(chaptersQuery), messages: has(messagesQuery), markers: has(markersQuery) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function envelope(sessionId: string, type: string, extra: Record<string, unknown> = {}): SessionEventEnvelope {
  return {
    sessionId,
    sequence: 1,
    timestamp: NOW + 60_000,
    event: { type, ...extra } as SessionEventEnvelope['event'],
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  listMeta = vi.fn(async () => ({ success: true, sessions: SESSION_META }))
  getSegments = vi.fn(async () => ({ success: true, segments: [] }))
  getMessagesPage = vi.fn(async () => ({ success: true, messages: [] }))
  getUserMarkers = vi.fn(async () => ({ success: true, markers: [] }))
  create = vi.fn(async () => ({ success: true, session: { id: 'new-1' } }))
  updateWorkingDirectory = vi.fn(async () => ({ success: true }))
  updatePin = vi.fn(async () => ({ success: true }))
  rename = vi.fn(async () => ({ success: true }))
  remove = vi.fn(async () => ({ success: true, deletedCount: 1 }))
  emit = undefined
  emitLifecycle = undefined
  unsubscribed = 0
  const port: SessionsPort = {
    ready: async () => undefined,
    listMeta: () => listMeta(),
    getSegments: (id) => getSegments(id),
    getMessagesPage: (id, limit) => getMessagesPage(id, limit),
    getUserMarkers: (id) => getUserMarkers(id),
    create: (request) => create(request),
    updateWorkingDirectory: (id, dir) => updateWorkingDirectory(id, dir),
    updatePin: (id, isPinned) => updatePin(id, isPinned),
    rename: (id, newName) => rename(id, newName),
    delete: (id) => remove(id),
    onSessionEvent: (callback) => {
      emit = callback
      return () => {
        unsubscribed += 1
        emit = undefined
      }
    },
    onSessionLifecycle: (callback) => {
      emitLifecycle = callback
      return () => {
        emitLifecycle = undefined
      }
    },
  }
  configureSessionsPort(port)
  useSessionsSource.getState().reset()
  useExposeStore.setState({ ...initialExposeState })
  useWorkbenchStore.getState().reset()
})

afterEach(() => {
  useSessionsSource.getState().reset()
  vi.useRealTimers()
})

async function start() {
  await useSessionsSource.getState().start()
}

describe('start', () => {
  it('拉一次列表并投影成组;状态走到 ready', async () => {
    await start()
    const state = useSessionsSource.getState()
    expect(sessionsQuery.get().phase).toBe('ready')
    expect(state.sessions.map((s) => s.id)).toEqual(LISTED_IDS)
    expect(state.sessions.map((s) => s.id)).toContain('rm-release')
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('幂等:再叫一次不会拉第二遍,也不会订第二条 SSE', async () => {
    await start()
    await start()
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('后端说不成功时进 error 并留住那句人话 —— **不回退 mock**', async () => {
    listMeta.mockResolvedValue({ success: false, error: '连不上' })
    await start()
    expect(sessionsQuery.get().error).toBe('连不上')
    expect(sessionsQuery.get().phase).toBe('initial')
    expect(useSessionsSource.getState().sessions).toEqual([])
  })

  it('reset 会退订', async () => {
    await start()
    useSessionsSource.getState().reset()
    expect(unsubscribed).toBe(1)
  })
})

describe('列表那一格 query', () => {
  it('equals:同一份答案重拉 —— dataRev 不动、data 不换引用、屏幕那一份一格不重投影', async () => {
    await start()
    const rev = sessionsQuery.get().dataRev
    const data = sessionsQuery.get().data
    const { sessions, projects } = useSessionsSource.getState()

    await useSessionsSource.getState().refresh()

    expect(listMeta).toHaveBeenCalledTimes(2)
    expect(sessionsQuery.get().dataRev).toBe(rev)
    expect(sessionsQuery.get().data).toBe(data)
    expect(useSessionsSource.getState().sessions).toBe(sessions)
    expect(useSessionsSource.getState().projects).toBe(projects)
    expect(sessionsQuery.get().updatedAt).toBeGreaterThan(0)
  })

  it('内容真变了就该换:dataRev 前进,屏幕那一份跟着重投影', async () => {
    await start()
    const rev = sessionsQuery.get().dataRev
    const sessionsBefore = useSessionsSource.getState().sessions

    listMeta.mockResolvedValue({
      success: true,
      sessions: SESSION_META.map((m) => (m.id === 'os-compact' ? { ...m, name: '换了个名字' } : m)),
    })
    await useSessionsSource.getState().refresh()

    expect(sessionsQuery.get().dataRev).toBe(rev + 1)
    expect(useSessionsSource.getState().sessions).not.toBe(sessionsBefore)
    expect(
      useSessionsSource.getState().sessions.find((s) => s.id === 'os-compact')!.title,
    ).toBe('换了个名字')
  })

  it('律②:重拉在飞时旧列表一直在屏上,phase 不退回 initial(骨架一次都不画)', async () => {
    await start()
    const before = useSessionsSource.getState().sessions
    const gate = deferred<{ success: true; sessions: typeof SESSION_META }>()
    listMeta.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().refresh()
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionsQuery.get().inflight).toBe(true)
    expect(sessionsQuery.get().phase).toBe('ready')
    expect(useSessionsSource.getState().sessions).toBe(before)

    gate.resolve({ success: true, sessions: SESSION_META })
    await flying
    expect(useSessionsSource.getState().sessions).toBe(before)
  })

  it('重拉失败:那句原话记在这一格上,而上一份列表**一条都没少**', async () => {
    await start()
    const before = useSessionsSource.getState().sessions
    listMeta.mockResolvedValue({ success: false, error: '断了' })

    await useSessionsSource.getState().refresh()

    expect(sessionsQuery.get().error).toBe('断了')
    expect(sessionsQuery.get().phase).toBe('ready')
    expect(useSessionsSource.getState().sessions).toBe(before)
  })
})

describe('SSE 判据', () => {
  it('a:不认识的 sessionId → 整表重拉(新建会话唯一可靠的迹象)', async () => {
    await start()
    emit?.(envelope('brand-new', SESSION_EVENT_TYPES.MESSAGE_CREATED))
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 50)
    expect(listMeta).toHaveBeenCalledTimes(2)
  })

  it('a:节流 —— 一串事件塌成一次重拉', async () => {
    await start()
    for (let i = 0; i < 20; i += 1) {
      emit?.(envelope('brand-new', SESSION_EVENT_TYPES.MESSAGE_CREATED))
    }
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 50)
    expect(listMeta).toHaveBeenCalledTimes(2)
  })

  it('b:改名是增量 —— 只改那一格标题,一次请求都不发', async () => {
    await start()
    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.SESSION_RENAMED, { name: '新名字' }))
    const renamed = useSessionsSource.getState().sessions.find((s) => s.id === 'os-compact')
    expect(renamed?.title).toBe('新名字')
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 50)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('b′:换模型是增量 —— 只改那一行的 provider/model,一次请求都不发;同值再推账本不动', async () => {
    await start()
    emit?.(
      envelope('os-compact', SESSION_EVENT_TYPES.SESSION_MODEL_CHANGED, {
        provider: 'deepseek',
        model: 'deepseek-flash',
      }),
    )
    const changed = useSessionsSource.getState().sessions.find((s) => s.id === 'os-compact')
    expect(changed?.provider).toBe('deepseek')
    expect(changed?.model).toBe('deepseek-flash')

    const rev = sessionsQuery.get().dataRev
    const data = sessionsQuery.get().data
    emit?.(
      envelope('os-compact', SESSION_EVENT_TYPES.SESSION_MODEL_CHANGED, {
        provider: 'deepseek',
        model: 'deepseek-flash',
      }),
    )
    expect(sessionsQuery.get().dataRev).toBe(rev)
    expect(sessionsQuery.get().data).toBe(data)

    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.SESSION_MODEL_CHANGED, { provider: 'openai' }))
    expect(sessionsQuery.get().data).toBe(data)

    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 50)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('c:消息动了 → 抬时间 + 标脏那条会话的消息与锚点缓存,但不重拉整表', async () => {
    await start()
    await useSessionsSource.getState().ensureMessages('os-compact')
    await useSessionsSource.getState().ensureMarkers('os-compact')
    expect(cached('os-compact').messages).toBe(true)

    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED))
    const state = useSessionsSource.getState()
    expect(cached('os-compact').messages).toBe(true)
    expect(cached('os-compact').markers).toBe(true)
    expect(state.sessions.find((s) => s.id === 'os-compact')!.updatedAt).toBe(NOW + 60_000)

    await useSessionsSource.getState().ensureMessages('os-compact')
    await useSessionsSource.getState().ensureMarkers('os-compact')
    expect(getMessagesPage).toHaveBeenCalledTimes(2)
    expect(getUserMarkers).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 50)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('c:那条会话从来没人问过时不凭空建格(标脏对没建过的键是恒等变换)', async () => {
    await start()
    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED))
    expect(messagesQuery.keys()).not.toContain('os-compact')
    expect(markersQuery.keys()).not.toContain('os-compact')
  })

  it('d:只有 stream:complete 额外标脏章节(章节是一轮跑完才推导出来的)', async () => {
    await start()
    await useSessionsSource.getState().ensureChapters('os-compact')
    expect(getSegments).toHaveBeenCalledTimes(1)

    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.MESSAGE_UPDATED))
    await useSessionsSource.getState().ensureChapters('os-compact')
    expect(getSegments).toHaveBeenCalledTimes(1)

    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.STREAM_COMPLETE))
    expect(cached('os-compact').chapters).toBe(true)
    await useSessionsSource.getState().ensureChapters('os-compact')
    expect(getSegments).toHaveBeenCalledTimes(2)
  })

  it('b:改名一格缓存都不动 —— 名字变了不等于正文变了', async () => {
    await start()
    await useSessionsSource.getState().ensureMessages('os-compact')
    await useSessionsSource.getState().ensureMarkers('os-compact')
    await useSessionsSource.getState().ensureChapters('os-compact')

    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.SESSION_RENAMED, { name: '新名字' }))
    await useSessionsSource.getState().ensureMessages('os-compact')
    await useSessionsSource.getState().ensureMarkers('os-compact')
    await useSessionsSource.getState().ensureChapters('os-compact')
    expect(getMessagesPage).toHaveBeenCalledTimes(1)
    expect(getUserMarkers).toHaveBeenCalledTimes(1)
    expect(getSegments).toHaveBeenCalledTimes(1)
  })

  it('a 问的是**全库账**不是屏幕:账上认识的会话在发事件,一次都不重拉', async () => {
    listMeta.mockResolvedValue({ success: true, sessions: [...SESSION_META, AGENT_SESSION_META] })
    await start()
    expect(useSessionsSource.getState().sessions.map((s) => s.id)).toContain(AGENT_SESSION_META.id)
    expect(listMeta).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 5; i += 1) {
      emit?.(envelope(AGENT_SESSION_META.id, SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED))
    }
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS * 2)
    expect(listMeta).toHaveBeenCalledTimes(1)
    expect(useSessionsSource.getState().sessions).toHaveLength(LISTED + 1)
  })

  it('别的工作区里的会话来一条 delta:账上照样更新,屏幕那一份**刻意不重投影**', async () => {
    const elsewhere = {
      id: 'in-other-space',
      name: '别处的会话',
      createdAt: NOW,
      updatedAt: NOW,
      workspaceId: 'ws-other',
    }
    listMeta.mockResolvedValue({ success: true, sessions: [...SESSION_META, elsewhere] })
    await start()
    expect(sessionsQuery.get().data!.map((s) => s.id)).toContain('in-other-space')
    expect(useSessionsSource.getState().sessions.map((s) => s.id)).not.toContain('in-other-space')

    const sessions = useSessionsSource.getState().sessions
    const projects = useSessionsSource.getState().projects
    const rev = sessionsQuery.get().dataRev

    emit?.(envelope('in-other-space', SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED))

    expect(sessionsQuery.get().dataRev).toBe(rev + 1)
    expect(sessionsQuery.get().data!.find((s) => s.id === 'in-other-space')!.updatedAt).toBe(
      NOW + 60_000,
    )
    expect(useSessionsSource.getState().sessions).toBe(sessions)
    expect(useSessionsSource.getState().projects).toBe(projects)
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS * 2)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('a 的另一半:认识的会话只打增量 —— 一发请求都不发,而且那一格真的变了', async () => {
    await start()
    const rev = sessionsQuery.get().dataRev
    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED))
    expect(sessionsQuery.get().dataRev).toBe(rev + 1)
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS * 2)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('增量抬不动就不抬:信封比账上还旧时,连一次重投影都没有', async () => {
    await start()
    const sessions = useSessionsSource.getState().sessions
    const rev = sessionsQuery.get().dataRev
    emit?.({
      sessionId: 'os-compact',
      sequence: 1,
      timestamp: 1,
      event: { type: SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED } as SessionEventEnvelope['event'],
    })
    expect(sessionsQuery.get().dataRev).toBe(rev)
    expect(useSessionsSource.getState().sessions).toBe(sessions)
  })

  it('e:与列表无关的事件一律忽略', async () => {
    await start()
    const before = useSessionsSource.getState().sessions
    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.TOOL_CALL))
    emit?.(envelope('os-compact', SESSION_EVENT_TYPES.PERMISSION_REQUEST))
    expect(useSessionsSource.getState().sessions).toBe(before)
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS + 50)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })
})

describe('按需取数', () => {
  it('章节 / 消息 / 锚点各拉一次就缓存,重复叫不再发请求', async () => {
    await start()
    const source = useSessionsSource.getState()
    await Promise.all([source.ensureChapters('os-provider'), source.ensureChapters('os-provider')])
    await source.ensureChapters('os-provider')
    await source.ensureMessages('os-provider')
    await source.ensureMessages('os-provider')
    await source.ensureMarkers('os-provider')
    await source.ensureMarkers('os-provider')
    expect(getSegments).toHaveBeenCalledTimes(1)
    expect(getMessagesPage).toHaveBeenCalledTimes(1)
    expect(getUserMarkers).toHaveBeenCalledTimes(1)
  })

  it('开面时不批量拉:只拉了列表,一条会话的正文都没碰', async () => {
    await start()
    expect(getSegments).not.toHaveBeenCalled()
    expect(getMessagesPage).not.toHaveBeenCalled()
    expect(getUserMarkers).not.toHaveBeenCalled()
  })

  it('拉失败缓存成空表 —— 它是「这条会话没有目录」,不是整个面的错误', async () => {
    await start()
    getSegments.mockRejectedValue(new Error('boom'))
    await useSessionsSource.getState().ensureChapters('os-provider')
    expect(chaptersQuery.get('os-provider').get().data).toEqual([])
    expect(chaptersQuery.get('os-provider').get().error).toBeUndefined()
    expect(sessionsQuery.get().error).toBeUndefined()
    expect(sessionsQuery.get().phase).toBe('ready')
  })

  it('键控:三族各按 sessionId 分格,一格答案不串到另一格', async () => {
    await start()
    getSegments.mockImplementation(async (id: string) => ({
      success: true,
      segments: [{ id: `${id}-seg`, title: id, detail: '', kind: 'task', startMessageId: 'm1' }],
    }))
    await useSessionsSource.getState().ensureChapters('os-provider')
    await useSessionsSource.getState().ensureChapters('os-compact')
    expect(chaptersQuery.get('os-provider').get().data?.[0].title).toBe('os-provider')
    expect(chaptersQuery.get('os-compact').get().data?.[0].title).toBe('os-compact')
    expect(cached('os-provider')).toEqual({ chapters: true, messages: false, markers: false })
  })

  it('锚点同帧双发只飞一发(迁移前它是三条里唯一没有去重的那条)', async () => {
    await start()
    const gate = deferred<{ success: true; markers: never[] }>()
    getUserMarkers.mockReturnValue(gate.promise)
    const both = Promise.all([
      useSessionsSource.getState().ensureMarkers('os-provider'),
      useSessionsSource.getState().ensureMarkers('os-provider'),
    ])
    await vi.advanceTimersByTimeAsync(0)
    expect(getUserMarkers).toHaveBeenCalledTimes(1)
    expect(markersQuery.get('os-provider').get().inflight).toBe(true)
    gate.resolve({ success: true, markers: [] })
    await both
    expect(getUserMarkers).toHaveBeenCalledTimes(1)
  })

  it('律②:后台补拉在飞时,旧章节一直在屏上', async () => {
    await start()
    const seg = (title: string) => ({
      success: true,
      segments: [{ id: 's1', title, detail: '', kind: 'task', startMessageId: 'm1' }],
    })
    getSegments.mockResolvedValue(seg('第一版'))
    await useSessionsSource.getState().ensureChapters('os-provider')
    expect(chaptersQuery.get('os-provider').get().data?.[0].title).toBe('第一版')

    const off = chaptersQuery.get('os-provider').subscribe(() => undefined)
    const gate = deferred<ReturnType<typeof seg>>()
    getSegments.mockReturnValue(gate.promise)
    emit?.(envelope('os-provider', SESSION_EVENT_TYPES.STREAM_COMPLETE))

    const flying = chaptersQuery.get('os-provider').get()
    expect(flying.inflight).toBe(true)
    expect(flying.data?.[0].title).toBe('第一版')
    expect(flying.phase).toBe('ready')

    gate.resolve(seg('第二版'))
    await vi.advanceTimersByTimeAsync(0)
    expect(chaptersQuery.get('os-provider').get().data?.[0].title).toBe('第二版')
    off()
  })
})


describe('写路:一只 mutation,两口一个联合', () => {
  it('忙态是**逐格**的:建会话占 CREATE_KEY,换目录占 workdir:<会话 id>', async () => {
    await start()
    const gate = deferred<{ success: true; session: { id: string } }>()
    create.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().create(null)
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionMutation.isPending(CREATE_KEY)).toBe(true)
    expect(sessionMutation.isPending(workdirKey('os-compact'))).toBe(false)

    gate.resolve({ success: true, session: { id: 'new-1' } })
    await flying
    expect(sessionMutation.isPending(CREATE_KEY)).toBe(false)
  })

  it('换目录的忙态跟着会话走:换 A 的目录,B 那一格不亮', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    updateWorkingDirectory.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().setWorkingDirectory('os-compact', ONETHING_DIR)
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionMutation.isPending(workdirKey('os-compact'))).toBe(true)
    expect(sessionMutation.isPending(workdirKey('os-provider'))).toBe(false)
    expect(sessionMutation.isPending(CREATE_KEY)).toBe(false)

    gate.resolve({ success: true })
    await flying
    expect(sessionMutation.isPending(workdirKey('os-compact'))).toBe(false)
  })

  it('create:回来的那一刻列表里已经有它 —— 对账那一发排在返回之前', async () => {
    await start()
    create.mockImplementation(async () => {
      listMeta.mockResolvedValue({
        success: true,
        sessions: [...SESSION_META, { id: 'new-1', name: 'New Chat', createdAt: NOW, updatedAt: NOW }],
      })
      return { success: true, session: { id: 'new-1' } }
    })
    expect(useSessionsSource.getState().sessions.map((s) => s.id)).not.toContain('new-1')

    const outcome = await useSessionsSource.getState().create(null)

    expect(outcome).toEqual({ ok: true, sessionId: 'new-1' })
    expect(listMeta).toHaveBeenCalledTimes(2)
    expect(useSessionsSource.getState().sessions.map((s) => s.id)).toContain('new-1')
  })

  it('忙态在对账之前解除,而 create 自己要等到对账落地才返回', async () => {
    await start()
    const gate = deferred<{ success: true; sessions: typeof SESSION_META }>()
    listMeta.mockReturnValue(gate.promise)

    let returned = false
    const flying = useSessionsSource.getState().create(null)
    void flying.then(() => {
      returned = true
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionMutation.isPending(CREATE_KEY)).toBe(false)
    expect(returned).toBe(false)
    expect(listMeta).toHaveBeenCalledTimes(2)

    gate.resolve({ success: true, sessions: SESSION_META })
    await flying
    expect(returned).toBe(true)
  })

  it('setWorkingDirectory 成功:同步重拉,回来的那一刻归属已经跟着换了', async () => {
    await start()
    const inProject = () =>
      useSessionsSource
        .getState()
        .sessions.filter((s) => s.projectId === ONETHING_DIR)
        .map((s) => s.id)
    expect(inProject()).not.toContain('lo-notes')
    listMeta.mockImplementation(async () => ({
      success: true,
      sessions: SESSION_META.map((m) =>
        m.id === 'lo-notes' ? { ...m, workingDirectory: ONETHING_DIR } : m,
      ),
    }))

    const outcome = await useSessionsSource.getState().setWorkingDirectory('lo-notes', ONETHING_DIR)

    expect(outcome).toEqual({ ok: true })
    expect(updateWorkingDirectory).toHaveBeenCalledWith('lo-notes', ONETHING_DIR)
    expect(listMeta).toHaveBeenCalledTimes(2)
    expect(inProject()).toContain('lo-notes')
  })

  it('setWorkingDirectory:后端说不行 → **原话**原样交出去,一次重拉都不发', async () => {
    await start()
    updateWorkingDirectory.mockResolvedValue({
      success: false,
      error: 'Working directory must stay inside the workspace sandbox root.',
    })

    const outcome = await useSessionsSource.getState().setWorkingDirectory('lo-notes', '/nope')

    expect(outcome).toEqual({
      ok: false,
      error: 'Working directory must stay inside the workspace sandbox root.',
    })
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('setWorkingDirectory:端口自己抛也收成同一种答案(不是一次没人接的 rejection)', async () => {
    await start()
    updateWorkingDirectory.mockRejectedValue(new Error('socket 断了'))

    const outcome = await useSessionsSource.getState().setWorkingDirectory('lo-notes', '/nope')

    expect(outcome).toEqual({ ok: false, error: 'socket 断了' })
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('乐观:那一发还在飞,账本上就已经翻了(就地更新,律①)', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    updatePin.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().setPinned('lo-notes', true)
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.isPinned).toBe(
      true,
    )

    gate.resolve({ success: true })
    await flying
  })

  it('乐观那一笔在**写没成**时翻回去 —— 屏幕上不许留一条后端并不认的置顶', async () => {
    await start()
    updatePin.mockResolvedValue({ success: false, error: '这条会话不在' })

    const result = await useSessionsSource.getState().setPinned('lo-notes', true)

    expect(result).toEqual({ ok: false, error: '这条会话不在' })
    expect(listMeta).toHaveBeenCalledTimes(1)
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.isPinned).toBe(
      false,
    )
  })

  it('setPinned 成功:同步重拉,回来的那一刻列表里那条已经是置顶的', async () => {
    await start()
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.isPinned).toBe(
      false,
    )
    listMeta.mockResolvedValue({
      success: true,
      sessions: SESSION_META.map((m) => (m.id === 'lo-notes' ? { ...m, isPinned: true } : m)),
    })

    const result = await useSessionsSource.getState().setPinned('lo-notes', true)

    expect(result).toEqual({ ok: true })
    expect(updatePin).toHaveBeenCalledWith('lo-notes', true)
    expect(listMeta).toHaveBeenCalledTimes(2)
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.isPinned).toBe(
      true,
    )
  })

  it('置顶的忙态按会话分格(pin:<id>),与换目录那一格互不干涉', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    updatePin.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().setPinned('os-compact', true)
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionMutation.isPending(pinKey('os-compact'))).toBe(true)
    expect(sessionMutation.isPending(pinKey('os-provider'))).toBe(false)
    expect(sessionMutation.isPending(workdirKey('os-compact'))).toBe(false)

    gate.resolve({ success: true })
    await flying
    expect(sessionMutation.isPending(pinKey('os-compact'))).toBe(false)
  })

  it('后端说不行 → **原话**原样交出去,一次重拉都不发', async () => {
    await start()
    updatePin.mockResolvedValue({ success: false, error: '这条会话不在' })
    const result = await useSessionsSource.getState().setPinned('lo-notes', true)
    expect(result).toEqual({ ok: false, error: '这条会话不在' })
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('端口自己抛也收成同一种答案(不是一次没人接的 rejection)', async () => {
    await start()
    updatePin.mockRejectedValue(new Error('socket 断了'))
    expect(await useSessionsSource.getState().setPinned('lo-notes', true)).toEqual({
      ok: false,
      error: 'socket 断了',
    })
  })

  it('空 id 连一发都不打 —— 它是问错了的话,不是一次失败的写', async () => {
    await start()
    expect(await useSessionsSource.getState().setPinned('', true)).toEqual({
      ok: false,
      error: 'sessionId 为空',
    })
    expect(updatePin).not.toHaveBeenCalled()
  })

  it('setWorkingDirectory:空 id 连一发都不打 —— 它是问错了的话,不是一次失败的写', async () => {
    await start()
    const outcome = await useSessionsSource.getState().setWorkingDirectory('', ONETHING_DIR)
    expect(outcome).toEqual({ ok: false, error: 'sessionId 为空' })
    expect(updateWorkingDirectory).not.toHaveBeenCalled()
  })
})

describe('改名(A2)', () => {
  it('乐观:那一发还在飞,账本上的名字就已经换了(就地更新,律①)', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    rename.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().rename('lo-notes', '随手记 → 周记')
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title).toBe(
      '随手记 → 周记',
    )

    gate.resolve({ success: true })
    await flying
  })

  it('成功:同步重拉,回来的那一刻列表里那条已经是新名字', async () => {
    await start()
    listMeta.mockResolvedValue({
      success: true,
      sessions: SESSION_META.map((m) => (m.id === 'lo-notes' ? { ...m, name: '周记' } : m)),
    })

    const result = await useSessionsSource.getState().rename('lo-notes', '周记')

    expect(result).toEqual({ ok: true })
    expect(rename).toHaveBeenCalledWith('lo-notes', '周记')
    expect(listMeta).toHaveBeenCalledTimes(2)
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title).toBe('周记')
  })

  it('后端说不行 → **原话**原样交出去,乐观那一笔翻回原名,一次重拉都不发', async () => {
    await start()
    const before = useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title
    rename.mockResolvedValue({ success: false, error: '这条会话不在' })

    const result = await useSessionsSource.getState().rename('lo-notes', '改不成')

    expect(result).toEqual({ ok: false, error: '这条会话不在' })
    expect(listMeta).toHaveBeenCalledTimes(1)
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title).toBe(before)
  })

  it('端口自己抛也收成同一种答案(不是一次没人接的 rejection)', async () => {
    await start()
    const before = useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title
    rename.mockRejectedValue(new Error('socket 断了'))
    expect(await useSessionsSource.getState().rename('lo-notes', 'x')).toEqual({
      ok: false,
      error: 'socket 断了',
    })
    expect(useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title).toBe(before)
  })

  it('空串 / 只有空白 / 一个字没变 = **当没改**:一发都不打,答 ok', async () => {
    await start()
    const before = useSessionsSource.getState().sessions.find((x) => x.id === 'lo-notes')!.title
    expect(await useSessionsSource.getState().rename('lo-notes', '')).toEqual({ ok: true })
    expect(await useSessionsSource.getState().rename('lo-notes', '   ')).toEqual({ ok: true })
    expect(await useSessionsSource.getState().rename('lo-notes', before)).toEqual({ ok: true })
    expect(rename).not.toHaveBeenCalled()
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('两头的空白剪掉才写出去(屏幕上看不见的空格不该进账本)', async () => {
    await start()
    await useSessionsSource.getState().rename('lo-notes', '  周记  ')
    expect(rename).toHaveBeenCalledWith('lo-notes', '周记')
  })

  it('忙态按会话分格(rename:<id>),与置顶 / 换目录那两格互不干涉', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    rename.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().rename('os-compact', '新名字')
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionMutation.isPending(renameKey('os-compact'))).toBe(true)
    expect(sessionMutation.isPending(renameKey('os-provider'))).toBe(false)
    expect(sessionMutation.isPending(pinKey('os-compact'))).toBe(false)

    gate.resolve({ success: true })
    await flying
    expect(sessionMutation.isPending(renameKey('os-compact'))).toBe(false)
  })

  it('空 id 连一发都不打 —— 它是问错了的话,不是一次失败的写', async () => {
    await start()
    expect(await useSessionsSource.getState().rename('', 'x')).toEqual({
      ok: false,
      error: 'sessionId 为空',
    })
    expect(rename).not.toHaveBeenCalled()
  })
})

describe('删除(A2)', () => {
  it('成功:一发写 + 一次同步重拉;**没有乐观摘除**(谁离场由事件那份名单说)', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    remove.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().remove('lo-notes')
    expect(useSessionsSource.getState().sessions.map((x) => x.id)).toContain('lo-notes')

    listMeta.mockResolvedValue({
      success: true,
      sessions: SESSION_META.filter((m) => m.id !== 'lo-notes'),
    })
    gate.resolve({ success: true })
    expect(await flying).toEqual({ ok: true })
    expect(remove).toHaveBeenCalledWith('lo-notes')
    expect(listMeta).toHaveBeenCalledTimes(2)
    expect(useSessionsSource.getState().sessions.map((x) => x.id)).not.toContain('lo-notes')
  })

  it('后端说不行 → 原话原样交出去,那一行留在屏上,一次重拉都不发', async () => {
    await start()
    remove.mockResolvedValue({ success: false, error: '这条会话不在' })

    expect(await useSessionsSource.getState().remove('lo-notes')).toEqual({
      ok: false,
      error: '这条会话不在',
    })
    expect(listMeta).toHaveBeenCalledTimes(1)
    expect(useSessionsSource.getState().sessions.map((x) => x.id)).toContain('lo-notes')
  })

  it('端口自己抛也收成同一种答案', async () => {
    await start()
    remove.mockRejectedValue(new Error('socket 断了'))
    expect(await useSessionsSource.getState().remove('lo-notes')).toEqual({
      ok: false,
      error: 'socket 断了',
    })
    expect(useSessionsSource.getState().sessions.map((x) => x.id)).toContain('lo-notes')
  })

  it('忙态按会话分格(delete:<id>)—— 删两条是两件独立的事', async () => {
    await start()
    const gate = deferred<{ success: true }>()
    remove.mockReturnValue(gate.promise)

    const flying = useSessionsSource.getState().remove('os-compact')
    await vi.advanceTimersByTimeAsync(0)

    expect(sessionMutation.isPending(deleteKey('os-compact'))).toBe(true)
    expect(sessionMutation.isPending(deleteKey('os-provider'))).toBe(false)

    gate.resolve({ success: true })
    await flying
    expect(sessionMutation.isPending(deleteKey('os-compact'))).toBe(false)
  })

  it('空 id 连一发都不打', async () => {
    await start()
    expect(await useSessionsSource.getState().remove('')).toEqual({
      ok: false,
      error: 'sessionId 为空',
    })
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('会话删除(onSessionLifecycle)', () => {
  const deleted = (ids: string[]): SessionLifecycleEvent => ({
    type: 'deleted',
    sessionId: ids[0],
    cascadedSessionIds: ids,
  })

  it('收到 removed 就当场摘除,不等重拉、不发一条请求', async () => {
    await start()
    emitLifecycle!(deleted(['os-expose']))
    const state = useSessionsSource.getState()
    expect(state.sessions.map((s) => s.id)).not.toContain('os-expose')
    expect(state.sessions).toHaveLength(LISTED - 1)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('屏幕那一份跟着重投影:删光「无项目」那一档之后它一条都不剩', async () => {
    const LOOSE_SCOPE: ProjectScope = { kind: 'loose' }
    await start()
    const loose = () =>
      applyScope(useSessionsSource.getState().sessions, LOOSE_SCOPE).map((s) => s.id)
    expect(loose().sort()).toEqual(['lo-notes', 'wk-orphan'])
    emitLifecycle!(deleted(['lo-notes', 'wk-orphan']))
    expect(loose()).toEqual([])
  })

  it('级联名单里的每一条都摘 —— 不是只摘信封上那一条', async () => {
    await start()
    emitLifecycle!(deleted(['rm-release', 'dm-ying']))
    const ids = useSessionsSource.getState().sessions.map((s) => s.id)
    expect(ids).not.toContain('rm-release')
    expect(ids).not.toContain('dm-ying')
  })

  it('三份按需缓存一并丢格(级联子会话可能不在列表里,却在缓存里躺着)', async () => {
    await start()
    const source = useSessionsSource.getState()
    await source.ensureChapters('os-expose')
    await source.ensureMessages('os-expose')
    await source.ensureMarkers('os-expose')
    expect(cached('os-expose')).toEqual({ chapters: true, messages: true, markers: true })

    emitLifecycle!(deleted(['os-expose']))

    expect(chaptersQuery.keys()).not.toContain('os-expose')
    expect(messagesQuery.keys()).not.toContain('os-expose')
    expect(markersQuery.keys()).not.toContain('os-expose')
    expect(getSegments).toHaveBeenCalledTimes(1)

    await useSessionsSource.getState().ensureChapters('os-provider')
    emitLifecycle!(deleted(['lo-notes']))
    expect(cached('os-provider').chapters).toBe(true)
  })

  it('丢格之后再问就是一次真的首载(不是拿被删那条的旧答案顶)', async () => {
    await start()
    await useSessionsSource.getState().ensureChapters('os-expose')
    expect(getSegments).toHaveBeenCalledTimes(1)
    emitLifecycle!(deleted(['os-expose']))
    await useSessionsSource.getState().ensureChapters('os-expose')
    expect(getSegments).toHaveBeenCalledTimes(2)
  })

  it('还订着那一格的人当场看见「回到出厂」', async () => {
    await start()
    await useSessionsSource.getState().ensureMessages('os-expose')
    const seat = messagesQuery.get('os-expose')
    let heard = 0
    const off = seat.subscribe(() => {
      heard += 1
    })
    emitLifecycle!(deleted(['os-expose']))
    expect(heard).toBe(1)
    expect(seat.get().phase).toBe('initial')
    expect(seat.get().data).toBeUndefined()
    off()
  })

  it('级联名单里从来没人问过的键不会被凭空建出格来', async () => {
    await start()
    emitLifecycle!(deleted(['os-expose', 'never-asked']))
    expect(chaptersQuery.keys()).not.toContain('never-asked')
    expect(messagesQuery.keys()).not.toContain('never-asked')
    expect(markersQuery.keys()).not.toContain('never-asked')
  })

  it('created 那一半本批不接:新建仍走判据 a,不从这条订阅里再说一遍', async () => {
    await start()
    emitLifecycle!({ type: 'created', sessionId: 'brand-new' })
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS * 2)
    expect(listMeta).toHaveBeenCalledTimes(1)
    expect(useSessionsSource.getState().sessions).toHaveLength(LISTED)
  })

  it('删除事件本身不落判据 a —— 一次删除不该换来一次整表重拉', async () => {
    await start()
    emit!(envelope('never-seen', SESSION_EVENT_TYPES.SESSION_REMOVED))
    await vi.advanceTimersByTimeAsync(REFRESH_THROTTLE_MS * 2)
    expect(listMeta).toHaveBeenCalledTimes(1)
  })

  it('reset 会把这条订阅也退掉', async () => {
    await start()
    expect(emitLifecycle).toBeDefined()
    useSessionsSource.getState().reset()
    expect(emitLifecycle).toBeUndefined()
  })
})

describe('删除 → 形态夹持(接缝)', () => {
  it('Quick Look 正开着被删的那条 → 退回总览', async () => {
    await start()
    useExposeStore.getState().openQuickLook('os-expose')
    expect(useExposeStore.getState().view).toEqual({ mode: 'quicklook', sessionId: 'os-expose' })

    emitLifecycle!({ type: 'deleted', sessionId: 'os-expose', cascadedSessionIds: ['os-expose'] })

    expect(useExposeStore.getState().view).toEqual({ mode: 'overview' })
  })

  it('当前会话被删 → 清洗判据当场说这一格死了,树上那一格被摘掉', async () => {
    await start()
    useExposeStore.getState().enterSession('os-compact')
    expect(openSessionIds()).toContain('os-compact')
    expect(sessionAlive(sessionRefOf('os-compact'))).toBe(true)

    emitLifecycle!({ type: 'deleted', sessionId: 'os-compact', cascadedSessionIds: ['os-compact'] })

    expect(sessionAlive(sessionRefOf('os-compact'))).toBe(false)
    useWorkbenchStore.getState().sweepRefs(sessionAlive)
    expect(openSessionIds()).not.toContain('os-compact')
  })

  it('删的是别的会话时当前会话一格不动', async () => {
    await start()
    useExposeStore.getState().enterSession('os-compact')
    emitLifecycle!({ type: 'deleted', sessionId: 'lo-notes', cascadedSessionIds: ['lo-notes'] })
    useWorkbenchStore.getState().sweepRefs(sessionAlive)
    expect(openSessionIds()).toContain('os-compact')
  })
})
