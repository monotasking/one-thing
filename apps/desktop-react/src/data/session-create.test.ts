import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/ipc/chat'
import { configureSessionsPort, type SessionsPort } from './sessions-port'
import { configureAgentsPort, type AgentsPort } from './agents-port'
import { useAgentsSource } from './agents-source'
import { useSessionsSource } from './sessions-source'
import { chatSources, useChatSource } from './chat-source'
import { openSessionIds } from '../expose/components/__fixtures__/open-sessions'
import { useWorkbenchStore } from '../workbench/store'
import { focusTree } from '../focus/registry'
import { chooseNewSessionDir, newSessionDirNow, resetPendingNewSessionDraft, useExposeStore } from '../expose/store'
import { sessionRefOf } from '../content/session-ref'
import { refId } from '../workbench/kinds'
import { leavesOf } from '../workbench/tree'
import { initialExposeState } from '../expose/transitions'
import { useNotifyStore } from '../services/notify-store'
import { NOW, ONETHING_DIR, SESSION_META } from './__fixtures__/sessions'


const NEW_ID = 'created-1'

let create: ReturnType<typeof vi.fn>
let updateWorkingDirectory: ReturnType<typeof vi.fn>
let listMeta: ReturnType<typeof vi.fn>
let updateSessionAgent: ReturnType<typeof vi.fn>
let extra: SessionMeta[]
let focused: number

function sessionsPortStub(): SessionsPort {
  return {
    ready: async () => undefined,
    listMeta: () => listMeta(),
    getSegments: async () => ({ success: true, segments: [] }),
    getMessagesPage: async () => ({ success: true, messages: [] }),
    getUserMarkers: async () => ({ success: true, markers: [] }),
    create: (request) => create(request),
    updateWorkingDirectory: (id, dir) => updateWorkingDirectory(id, dir),
    updatePin: async () => ({ success: true }),
    rename: async () => ({ success: true }),
    delete: async () => ({ success: true }),
    onSessionEvent: () => () => undefined,
    onSessionLifecycle: () => () => undefined,
  }
}

function agentsPortStub(): AgentsPort {
  return {
    ready: async () => undefined,
    list: async () => ({ success: true, agents: [] }),
    updateSessionAgent: (sessionId, agentId) => updateSessionAgent(sessionId, agentId),
  }
}

beforeEach(() => {
  extra = []
  focused = 0
  create = vi.fn(async () => ({ success: true, session: { id: NEW_ID } }))
  updateWorkingDirectory = vi.fn(async () => ({ success: true }))
  listMeta = vi.fn(async () => ({ success: true, sessions: [...SESSION_META, ...extra] }))
  updateSessionAgent = vi.fn(async () => ({ success: true }))
  configureSessionsPort(sessionsPortStub())
  configureAgentsPort(agentsPortStub())
  focusTree.reset()
  const box = document.createElement('input')
  document.body.append(box)
  box.addEventListener('focus', () => void (focused += 1))
  const root = focusTree.register('root', null)
  root.setRoot(document.body)
  const composer = focusTree.register('composer', root.instanceId, { restingTarget: () => box })
  composer.setRoot(box.parentElement)
  useSessionsSource.getState().reset()
  useAgentsSource.getState().reset()
  useChatSource.getState().reset()
  useNotifyStore.getState().clear()
  useExposeStore.setState({ ...initialExposeState })
  useWorkbenchStore.getState().reset()
  resetPendingNewSessionDraft()
})

/** 屏幕上摆着几片空白页(`session:new` 保留键)—— 兑现 / 重复新建的判据。 */
function placeholderSeats(): number {
  const { regions } = useWorkbenchStore.getState()
  const wanted = refId(sessionRefOf(''))
  let n = 0
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) {
      for (const tab of leaf.tabs) if (refId(tab) === wanted) n += 1
    }
  }
  return n
}

afterEach(() => {
  focusTree.reset()
  document.body.innerHTML = ''
  useSessionsSource.getState().reset()
  useAgentsSource.getState().reset()
  useChatSource.getState().reset()
  configureSessionsPort(sessionsPortStub())
  configureAgentsPort(agentsPortStub())
})

function landOnServer(workingDirectory?: string): void {
  extra = [
    {
      id: NEW_ID,
      name: 'New Chat',
      createdAt: NOW,
      updatedAt: NOW,
      ...(workingDirectory ? { workingDirectory } : {}),
    },
  ]
}

describe('sessions-source.create:两发请求,次序即语义', () => {
  it('不带项目时只建、不落目录;请求体是空的(默认名归后端)', async () => {
    landOnServer()
    const outcome = await useSessionsSource.getState().create(null)

    expect(outcome).toEqual({ ok: true, sessionId: NEW_ID })
    expect(create).toHaveBeenCalledWith({ workspaceId: 'default' })
    expect(updateWorkingDirectory).not.toHaveBeenCalled()
  })

  it('带项目时建完再落一发工作目录', async () => {
    landOnServer(ONETHING_DIR)
    await useSessionsSource.getState().create(ONETHING_DIR)

    expect(updateWorkingDirectory).toHaveBeenCalledWith(NEW_ID, ONETHING_DIR)
  })

  it('建成那一拍记下「刚建成的会话」—— 空舞台判据据此不等账本冷载', async () => {
    landOnServer()
    expect(useSessionsSource.getState().justCreatedIds.has(NEW_ID)).toBe(false)

    await useSessionsSource.getState().create(null)

    expect(useSessionsSource.getState().justCreatedIds.has(NEW_ID)).toBe(true)
  })

  it('建完**同步**重拉:回来的那一刻新会话已经在列表与分组里', async () => {
    landOnServer(ONETHING_DIR)
    await useSessionsSource.getState().create(ONETHING_DIR)

    expect(listMeta).toHaveBeenCalledTimes(1)
    expect(useSessionsSource.getState().sessions.some((s) => s.id === NEW_ID)).toBe(true)
    const fresh = useSessionsSource.getState().sessions.find((s) => s.id === NEW_ID)
    expect(fresh?.projectId).toBe(ONETHING_DIR)
  })

  it('落目录失败不回滚:会话照样成立,但那句错要随结果交出去(不许无声)', async () => {
    landOnServer()
    updateWorkingDirectory.mockRejectedValueOnce(new Error('nope'))
    const outcome = await useSessionsSource.getState().create(ONETHING_DIR)

    expect(outcome).toEqual({ ok: true, sessionId: NEW_ID, workdirError: 'nope' })
  })

  it('落目录被后端拒(success:false)同样要说出去 —— 08-31 沙箱拒绝曾在这里无声蒸发', async () => {
    landOnServer()
    updateWorkingDirectory.mockResolvedValueOnce({
      success: false,
      error: 'Working directory must stay inside the workspace sandbox root.',
    })
    const outcome = await useSessionsSource.getState().create(ONETHING_DIR)

    expect(outcome).toEqual({
      ok: true,
      sessionId: NEW_ID,
      workdirError: 'Working directory must stay inside the workspace sandbox root.',
    })
  })

  it('后端说不行 → 把它那句话原样交出去,一次都不重拉', async () => {
    create.mockResolvedValueOnce({ success: false, error: '磁盘满了' })
    const outcome = await useSessionsSource.getState().create(null)

    expect(outcome).toEqual({ ok: false, error: '磁盘满了' })
    expect(listMeta).not.toHaveBeenCalled()
  })
})

describe('agents-source.applyPendingAgent:兑现一次就清账', () => {
  it('有预选的人 → 落盘并清空 pendingAgentId', async () => {
    await useAgentsSource.getState().switchAgent(null, 'reviewer')
    expect(useAgentsSource.getState().pendingAgentId).toBe('reviewer')

    await useAgentsSource.getState().applyPendingAgent(NEW_ID)

    expect(updateSessionAgent).toHaveBeenCalledWith(NEW_ID, 'reviewer')
    expect(useAgentsSource.getState().pendingAgentId).toBeNull()
  })

  it('没有预选的人 → 一发请求都不打', async () => {
    await useAgentsSource.getState().applyPendingAgent(NEW_ID)
    expect(updateSessionAgent).not.toHaveBeenCalled()
  })

  it('落盘失败照样清账(不留一块会连累下一条会话的牌),并 notify(warn)', async () => {
    await useAgentsSource.getState().switchAgent(null, 'reviewer')
    updateSessionAgent.mockResolvedValueOnce({ success: false, error: '查无此人' })

    await useAgentsSource.getState().applyPendingAgent(NEW_ID)

    expect(useAgentsSource.getState().pendingAgentId).toBeNull()
    const records = useNotifyStore.getState().items
    expect(records.some((r) => r.level === 'warn' && r.source === 'agent.switch')).toBe(true)
  })
})

describe('expose.newSession:新建 = 一片空白页,首次发送才落库', () => {
  it('只占位:一发请求都不打,屏幕上是一片空白页,光标交给输入框', async () => {
    await useExposeStore.getState().newSession(null)
    await Promise.resolve()
    await Promise.resolve()

    expect(create).not.toHaveBeenCalled()
    expect(listMeta).not.toHaveBeenCalled()
    expect(openSessionIds()).not.toContain(NEW_ID)
    expect(placeholderSeats()).toBe(1)
    expect(focused).toBe(1)
  })

  it('再按新建 = 回到同一片空白页(不开第二片),仍然不落库', async () => {
    await useExposeStore.getState().newSession(null)
    await useExposeStore.getState().newSession(ONETHING_DIR)

    expect(create).not.toHaveBeenCalled()
    expect(placeholderSeats()).toBe(1)
  })

  it('首次发送兑现:落库、空白页绑成真 id、兑现预选 agent、id 交给调用方', async () => {
    landOnServer(ONETHING_DIR)
    await useAgentsSource.getState().switchAgent(null, 'reviewer')
    await useExposeStore.getState().newSession(ONETHING_DIR)

    const sessionId = await useExposeStore.getState().materializeNewSession()

    expect(sessionId).toBe(NEW_ID)
    expect(openSessionIds()).toContain(NEW_ID)
    expect(placeholderSeats()).toBe(0)
    expect(updateSessionAgent).toHaveBeenCalledWith(NEW_ID, 'reviewer')
    expect(chatSources.get(NEW_ID)?.getState().sessionId).toBe(NEW_ID)
  })

  it('家按**点新建那一刻**算:中间切走了环境会话,兑现仍落原项目', async () => {
    await useSessionsSource.getState().start()
    useExposeStore.setState({ envSessionId: 'os-provider' })
    landOnServer(ONETHING_DIR)
    await useExposeStore.getState().newSessionInCurrentProject()
    useExposeStore.setState({ envSessionId: undefined })

    await useExposeStore.getState().materializeNewSession()

    expect(updateWorkingDirectory).toHaveBeenCalledWith(NEW_ID, ONETHING_DIR)
  })

  it('没有环境会话时不猜一个项目 —— 兑现出来的不属于任何项目', async () => {
    landOnServer()
    await useExposeStore.getState().newSessionInCurrentProject()

    await useExposeStore.getState().materializeNewSession()

    expect(updateWorkingDirectory).not.toHaveBeenCalled()
  })

  it('兑现失败:notify(error)、空白页还在、不碰输入框;家记回去,下一发仍落原项目', async () => {
    await useSessionsSource.getState().start()
    useExposeStore.setState({ envSessionId: 'os-provider' })
    await useExposeStore.getState().newSessionInCurrentProject()
    await Promise.resolve()
    await Promise.resolve()
    create.mockResolvedValueOnce({ success: false, error: '磁盘满了' })

    const sessionId = await useExposeStore.getState().materializeNewSession()

    expect(sessionId).toBeUndefined()
    expect(placeholderSeats()).toBe(1)
    expect(focused).toBe(1)
    const record = useNotifyStore.getState().items.find((r) => r.source === 'session.create')
    expect(record?.level).toBe('error')
    expect(record?.body).toBe('磁盘满了')

    landOnServer(ONETHING_DIR)
    useExposeStore.setState({ envSessionId: undefined })
    await useExposeStore.getState().materializeNewSession()
    expect(updateWorkingDirectory).toHaveBeenCalledWith(NEW_ID, ONETHING_DIR)
  })

  it('兑现一次一条:飞着的时候再按都当没按,被闸挡下的那一发交 undefined', async () => {
    landOnServer()
    await useExposeStore.getState().newSession(null)

    const [first, second] = await Promise.all([
      useExposeStore.getState().materializeNewSession(),
      useExposeStore.getState().materializeNewSession(),
    ])

    expect(create).toHaveBeenCalledTimes(1)
    expect(first).toBe(NEW_ID)
    expect(second).toBeUndefined()
  })

  it('没点过新建的兑现(命令直接 startSession):按当前环境会话的项目建', async () => {
    await useSessionsSource.getState().start()
    useExposeStore.setState({ envSessionId: 'os-provider' })
    landOnServer(ONETHING_DIR)

    await useExposeStore.getState().materializeNewSession()

    expect(updateWorkingDirectory).toHaveBeenCalledWith(NEW_ID, ONETHING_DIR)
  })
})

describe('expose.newSessionDetached:⌘T 同样只占位', () => {
  it('没开着空白页:答保留键让叶去摆,一发请求都不打;兑现时落环境会话的项目', async () => {
    await useSessionsSource.getState().start()
    useExposeStore.setState({ envSessionId: 'os-provider' })

    const key = await useExposeStore.getState().newSessionDetached()

    expect(key).toBe('new')
    expect(create).not.toHaveBeenCalled()

    landOnServer(ONETHING_DIR)
    expect(await useExposeStore.getState().materializeNewSession()).toBe(NEW_ID)
    expect(updateWorkingDirectory).toHaveBeenCalledWith(NEW_ID, ONETHING_DIR)
  })

  it('已开着空白页:召唤那一片、答 undefined(不开第二片)', async () => {
    await useExposeStore.getState().newSession(null)
    expect(placeholderSeats()).toBe(1)

    expect(await useExposeStore.getState().newSessionDetached()).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
    expect(placeholderSeats()).toBe(1)
  })
})

describe('新会话页上选目录', () => {
  it('选了就换,第一次发送建在那个目录里,建好之后不留给下一次', async () => {
    await useExposeStore.getState().newSession(null)
    expect(newSessionDirNow()).toBeNull()
    chooseNewSessionDir(ONETHING_DIR)
    expect(newSessionDirNow()).toBe(ONETHING_DIR)
    expect(create).not.toHaveBeenCalled()
    await useExposeStore.getState().materializeNewSession()
    expect(create).toHaveBeenCalledTimes(1)
    expect(updateWorkingDirectory).toHaveBeenCalledWith(NEW_ID, ONETHING_DIR)
    await useExposeStore.getState().newSession(null)
    expect(newSessionDirNow()).toBeNull()
  })

  it('没建成:选好的目录还在', async () => {
    create = vi.fn(async () => ({ success: false, error: 'x' }))
    await useExposeStore.getState().newSession(null)
    chooseNewSessionDir(ONETHING_DIR)
    await useExposeStore.getState().materializeNewSession()
    expect(newSessionDirNow()).toBe(ONETHING_DIR)
  })
})
