import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { AgentDefinition } from '@shared/ipc/agents'
import { AgentChip, gradientIndexOf } from '../AgentChip'
import { TopBar } from '../TopBar'
import { useAgentMenu } from '../agent-menu'
import { configureAgentsPort, type AgentsPort } from '../../data/agents-port'
import {
  agentMutation,
  agentsQuery,
  switchKey,
  toAgentOption,
  useAgentsSource,
} from '../../data/agents-source'
import { configureSessionsPort, type SessionsPort } from '../../data/sessions-port'
import { useSessionsSource } from '../../data/sessions-source'
import { useExposeStore } from '../../expose/store'
import { useNotifyStore } from '../../services/notify-store'
import { useStageStore } from '../../stage/store'
import type { SessionSummary } from '../../expose/types'


const NOW = 1_700_000_000_000

function agent(over: Partial<AgentDefinition> & { id: string; name: string }): AgentDefinition {
  return { systemPrompt: '', createdAt: NOW, updatedAt: NOW, ...over }
}

const REVIEWER = agent({ id: 'reviewer', name: '审阅者', description: '挑毛病的那个' })
const PLANNER = agent({ id: 'planner', name: '规划师', avatar: '🗺️', color: '#5b8f7d' })
const RADIO = agent({ id: 'radio-dj', name: '电台 DJ', kind: 'service' })
const GHOST = agent({ id: 'ghost', name: '退休的那位', status: 'retired' })

function session(over: Partial<SessionSummary> & { id: string }): SessionSummary {
  return {
    title: 's',
    kind: 'chat',
    isPinned: false,
    roomId: null,
    projectId: null,
    preview: '',
    digest: null,
    messageCount: null,
    updatedAt: NOW,
    model: null,
    provider: null,
    agentId: null,
    ...over,
  }
}

let list: ReturnType<typeof vi.fn>
let updateSessionAgent: ReturnType<typeof vi.fn>

function installPort(over: Partial<AgentsPort> = {}): void {
  configureAgentsPort({
    ready: async () => undefined,
    list: list as unknown as AgentsPort['list'],
    updateSessionAgent: updateSessionAgent as unknown as AgentsPort['updateSessionAgent'],
    ...over,
  })
}

function seedRoster(agents: AgentDefinition[]): void {
  agentsQuery.patch(agents.map(toAgentOption))
}

function seedSession(summary: SessionSummary | null): void {
  useSessionsSource.setState({ sessions: summary ? [summary] : [] })
  useExposeStore.setState({ currentSessionId: summary?.id ?? '' })
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
}

function installSessionsPort(listMeta?: SessionsPort['listMeta']): void {
  configureSessionsPort({
    ready: async () => undefined,
    listMeta: listMeta ?? (async () => ({ success: true, sessions: [] })),
    getSegments: async () => ({ success: true, segments: [] }),
    getMessagesPage: async () => ({ success: true, messages: [] }),
    getUserMarkers: async () => ({ success: true, markers: [] }),
    create: async () => ({ success: false, error: 'fake port' }),
    updateWorkingDirectory: async () => ({ success: true }),
    updatePin: async () => ({ success: true }),
    rename: async () => ({ success: true }),
    delete: async () => ({ success: true }),
    onSessionEvent: () => () => undefined,
    onSessionLifecycle: () => () => undefined,
  })
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  list = vi.fn(async () => ({ success: true, agents: [] }))
  updateSessionAgent = vi.fn(async () => ({ success: true }))
  installPort()
  installSessionsPort()
  useAgentsSource.getState().reset()
  useAgentMenu.setState({ open: false })
  useNotifyStore.setState({ items: [] })
  seedSession(null)
})

afterEach(() => {
  act(() => {
    installSessionsPort()
    useAgentsSource.getState().reset()
  })
})

describe('徽上写谁', () => {
  it('没有会话、名册也空:兜底名「默认助手」', () => {
    render(<AgentChip />)
    expect(screen.getByRole('button', { name: 'Agent 切换器' }).textContent).toContain('默认助手')
  })

  it('会话绑着具名 agent:写它的真名(不是 id)', () => {
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1', agentId: 'reviewer' }))
    render(<AgentChip />)
    expect(screen.getByRole('button', { name: 'Agent 切换器' }).textContent).toContain('审阅者')
  })

  it('默认助手的名字永远是界面文案,不取名册那份(后端出厂给的是英文 Default Agent)', () => {
    seedRoster([agent({ id: 'default', name: 'Default Agent' })])
    render(<AgentChip />)
    const chip = screen.getByRole('button', { name: 'Agent 切换器' })
    expect(chip.textContent).toContain('默认助手')
    expect(chip.textContent).not.toContain('Default Agent')
  })

  it('会话绑着一个名册里查不到的 id:退回默认名,不把 id 当名字画上去', () => {
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1', agentId: 'someone-else' }))
    render(<AgentChip />)
    const chip = screen.getByRole('button', { name: 'Agent 切换器' })
    expect(chip.textContent).toContain('默认助手')
    expect(chip.textContent).not.toContain('someone-else')
  })
})

describe('菜单', () => {
  const open = () =>
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Agent 切换器' }))
    })

  it('点徽开、再点关', () => {
    render(<AgentChip />)
    expect(screen.queryByRole('menu')).toBeNull()
    open()
    expect(screen.getByRole('menu')).toBeTruthy()
    open()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('名册行画名字与那句描述;默认助手永远在册', () => {
    seedRoster([REVIEWER, PLANNER])
    render(<AgentChip />)
    open()
    const menu = within(screen.getByRole('menu'))
    expect(menu.getByText('默认助手')).toBeTruthy()
    expect(menu.getByText('审阅者')).toBeTruthy()
    expect(menu.getByText('挑毛病的那个')).toBeTruthy()
    expect(menu.getByText('规划师')).toBeTruthy()
  })

  it('service 与墓碑不进名册(契约层的两条判定,不在这里重写)', () => {
    seedRoster([REVIEWER, RADIO, GHOST])
    render(<AgentChip />)
    open()
    expect(screen.queryByText('电台 DJ')).toBeNull()
    expect(screen.queryByText('退休的那位')).toBeNull()
  })

  it('选中打在当前那一行上', () => {
    seedRoster([REVIEWER, PLANNER])
    seedSession(session({ id: 's1', agentId: 'planner' }))
    render(<AgentChip />)
    open()
    const checked = screen
      .getAllByRole('menuitemradio')
      .filter((el) => el.getAttribute('aria-checked') === 'true')
    expect(checked).toHaveLength(1)
    expect(checked[0].textContent).toContain('规划师')
  })

  it('名册拉不到:只有默认助手 + 一行灰字,不假装', () => {
    render(<AgentChip />)
    open()
    expect(screen.getByText('名册不可用')).toBeTruthy()
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1)
  })

  it('「管理 Agents…」渲染但不可点(管理页不在本批)', () => {
    render(<AgentChip />)
    open()
    const manage = screen.getByRole('menuitem', { name: '管理 Agents…' })
    expect((manage as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('切换', () => {
  const open = () =>
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Agent 切换器' }))
    })

  it('有会话:调写面,徽当场换脸(乐观),菜单关上', async () => {
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1' }))
    render(<AgentChip />)
    open()
    await act(async () => {
      fireEvent.click(screen.getByText('审阅者'))
    })
    expect(updateSessionAgent).toHaveBeenCalledWith('s1', 'reviewer')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('写成功之后那块乐观的牌被撤掉(屏幕从此读后端事实)', async () => {
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1' }))
    await act(async () => {
      await useAgentsSource.getState().switchAgent('s1', 'reviewer')
    })
    expect(useAgentsSource.getState().optimistic).toEqual({})
  })

  it('写失败:牌撤回、notify(warn) 说出来,绝不假装成功', async () => {
    updateSessionAgent = vi.fn(async () => ({ success: false, error: '后端不让' }))
    installPort()
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1', agentId: 'planner' }))

    await act(async () => {
      await useAgentsSource.getState().switchAgent('s1', 'reviewer')
    })

    expect(useAgentsSource.getState().optimistic).toEqual({})
    const notes = useNotifyStore.getState().items
    expect(notes).toHaveLength(1)
    expect(notes[0].level).toBe('warn')
    expect(notes[0].source).toBe('agent.switch')
    expect(notes[0].body).toBe('后端不让')
  })

  it('没有会话:只记「下一条新会话归谁」,一条请求都不发', async () => {
    seedRoster([REVIEWER])
    render(<AgentChip />)
    open()
    await act(async () => {
      fireEvent.click(screen.getByText('审阅者'))
    })
    expect(updateSessionAgent).not.toHaveBeenCalled()
    expect(useAgentsSource.getState().pendingAgentId).toBe('reviewer')
    expect(screen.getByRole('button', { name: 'Agent 切换器' }).textContent).toContain('审阅者')
  })
})

describe('切换的生命周期(批 7a:写路迁 createMutation)', () => {
  it('对账的次序:重拉会话表**之后**才撤牌 —— 中间那一段仍由牌顶着', async () => {
    let releaseList: (() => void) | undefined
    installSessionsPort(async () => {
      await new Promise<void>((resolve) => {
        releaseList = resolve
      })
      return { success: true, sessions: [] }
    })
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1' }))

    const done = useAgentsSource.getState().switchAgent('s1', 'reviewer')
    await flush()

    expect(updateSessionAgent).toHaveBeenCalledWith('s1', 'reviewer')
    expect(agentMutation.isPending(switchKey('s1'))).toBe(false)
    expect(releaseList).toBeTruthy()
    expect(useAgentsSource.getState().optimistic).toEqual({ s1: 'reviewer' })

    releaseList?.()
    await done
    expect(useAgentsSource.getState().optimistic).toEqual({})
  })

  it('同一条会话在飞时,第二下切换被挡住 —— 不发第二发', async () => {
    let releaseWrite: (() => void) | undefined
    updateSessionAgent = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        releaseWrite = resolve
      })
      return { success: true }
    })
    installPort()
    seedRoster([REVIEWER, PLANNER])
    seedSession(session({ id: 's1' }))

    const first = useAgentsSource.getState().switchAgent('s1', 'reviewer')
    await flush()
    expect(agentMutation.isPending(switchKey('s1'))).toBe(true)

    await useAgentsSource.getState().switchAgent('s1', 'planner')
    expect(updateSessionAgent).toHaveBeenCalledTimes(1)

    releaseWrite?.()
    await first
    expect(agentMutation.isPending(switchKey('s1'))).toBe(false)
  })

  it('忙态是逐格的:另一条会话上那一格照样是闲的', async () => {
    let releaseWrite: (() => void) | undefined
    updateSessionAgent = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        releaseWrite = resolve
      })
      return { success: true }
    })
    installPort()
    seedRoster([REVIEWER])
    seedSession(session({ id: 's1' }))

    const first = useAgentsSource.getState().switchAgent('s1', 'reviewer')
    await flush()
    expect(agentMutation.isPending(switchKey('s1'))).toBe(true)
    expect(agentMutation.isPending(switchKey('s2'))).toBe(false)

    releaseWrite?.()
    await first
  })

  it('在飞时徽上 aria-busy;点第二下一发都不多发', async () => {
    let releaseWrite: (() => void) | undefined
    updateSessionAgent = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        releaseWrite = resolve
      })
      return { success: true }
    })
    installPort()
    seedRoster([REVIEWER, PLANNER])
    seedSession(session({ id: 's1' }))
    render(<AgentChip />)

    const chip = screen.getByRole('button', { name: 'Agent 切换器' })
    expect(chip.getAttribute('aria-busy')).toBe('false')

    act(() => {
      fireEvent.click(chip)
    })
    await act(async () => {
      fireEvent.click(screen.getByText('审阅者'))
      await flush()
    })
    expect(chip.getAttribute('aria-busy')).toBe('true')

    act(() => {
      fireEvent.click(chip)
    })
    await act(async () => {
      fireEvent.click(screen.getByText('规划师'))
      await flush()
    })
    expect(updateSessionAgent).toHaveBeenCalledTimes(1)

    await act(async () => {
      releaseWrite?.()
      await flush()
    })
    expect(chip.getAttribute('aria-busy')).toBe('false')
  })
})

describe('名册取数', () => {
  it('连通后拉一次', async () => {
    list = vi.fn(async () => ({ success: true, agents: [REVIEWER] }))
    installPort()
    await act(async () => {
      await useAgentsSource.getState().start()
    })
    expect(list).toHaveBeenCalledTimes(1)
    expect(agentsQuery.get().data?.map((a) => a.id)).toEqual(['reviewer'])
  })

  it('失败只重试一次就停,后端原话留在那一格上', async () => {
    list = vi.fn(async () => {
      throw new Error('断了')
    })
    installPort()
    await act(async () => {
      await useAgentsSource.getState().start()
    })
    expect(list).toHaveBeenCalledTimes(2)
    expect(agentsQuery.get().error).toBe('断了')
    expect(agentsQuery.get().data).toBeUndefined()
  })

  it('重拉失败:上一份名册还在屏上,错误与它并存(律②)', async () => {
    list = vi.fn(async () => ({ success: true, agents: [REVIEWER] }))
    installPort()
    await act(async () => {
      await useAgentsSource.getState().start()
    })
    list = vi.fn(async () => ({ success: false, error: '后端拒了' }))
    installPort()
    await act(async () => {
      await useAgentsSource.getState().refresh()
    })
    expect(agentsQuery.get().data?.map((a) => a.id)).toEqual(['reviewer'])
    expect(agentsQuery.get().error).toBe('后端拒了')
  })
})

describe('⌘J', () => {
  it('同一个开关:store 一翻,菜单就在', () => {
    render(<AgentChip />)
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => {
      useAgentMenu.getState().toggle()
    })
    expect(screen.getByRole('menu')).toBeTruthy()
    act(() => {
      useAgentMenu.getState().toggle()
    })
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('顶栏', () => {
  it('模型章已退役:顶栏上再也没有那枚写死的 claude-opus-5', () => {
    render(<TopBar />)
    expect(screen.queryByText('claude-opus-5')).toBeNull()
  })

  it('顶栏上没有 Agent 切换器', () => {
    render(<TopBar />)
    expect(screen.queryByRole('button', { name: 'Agent 切换器' })).toBeNull()
  })
})

describe('头像取色', () => {
  it('同一个 id 永远同一对渐变,且落在六对之内', () => {
    expect(gradientIndexOf('reviewer')).toBe(gradientIndexOf('reviewer'))
    for (const id of ['default', 'reviewer', 'planner', '', 'a-very-long-agent-id']) {
      expect(gradientIndexOf(id)).toBeGreaterThanOrEqual(0)
      expect(gradientIndexOf(id)).toBeLessThan(6)
    }
  })
})
