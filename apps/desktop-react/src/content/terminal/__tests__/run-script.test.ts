import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runScriptInTerminal, __resetRunTerminalsForTests } from '../run-script'
import type { TerminalState } from '../session'



interface FakeSession {
  state: TerminalState
  input: ReturnType<typeof vi.fn>
}

const sessions = new Map<string, FakeSession>()
let nextId = 0

const createTerminalTab = vi.fn(async (_cwd?: string) => {
  const id = `t${++nextId}`
  sessions.set(id, { state: 'live', input: vi.fn(() => Promise.resolve()) })
  return id
})
const requestTerminalFocus = vi.fn()
const placeEntryRef = vi.fn()
const summonRef = vi.fn(() => 'edge' as const)

const onTree = new Set<string>()

vi.mock('../../terminal-launcher', () => ({
  TERMINAL_ITEM_ID: 'terminal',
  createTerminalTab: (cwd?: string) => createTerminalTab(cwd),
}))

vi.mock('../registry', () => ({
  peekTerminalSession: (id: string) => {
    const live = sessions.get(id)
    return live ? { get: () => ({ state: live.state }) } : undefined
  },
  terminalSessionOf: (id: string) => sessions.get(id),
  requestTerminalFocus: (id: string) => requestTerminalFocus(id),
}))

vi.mock('../../../stage/store', () => ({
  useStageStore: { getState: () => ({ summonRef }) },
}))

vi.mock('../../../stage/entries', () => ({
  placeEntryRef: (itemId: string, ref: unknown) => placeEntryRef(itemId, ref),
}))

vi.mock('../../../workbench/store', () => ({
  useWorkbenchStore: { getState: () => ({ regions: {} }) },
  regionOfRefIn: (_regions: unknown, id: string) => (onTree.has(id) ? 'edge:bottom' : null),
}))

vi.mock('../../../data/sessions-source', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSessionsSource: { getState: () => ({ sessions: sessionRows }) },
}))

let sessionRows: { id: string; projectId?: string }[] = []

function landLastTerminal(): string {
  const id = `t${nextId}`
  onTree.add(`terminal:${id}`)
  return id
}

beforeEach(() => {
  __resetRunTerminalsForTests()
  sessions.clear()
  onTree.clear()
  sessionRows = []
  nextId = 0
  vi.clearAllMocks()
})

describe('第一次运行:新开一格并写进去', () => {
  it('① 建一格终端、点名焦点、摆出来,然后把脚本 + 回车写下去', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'ls -l', sessionId: 's1' })
    expect(createTerminalTab).toHaveBeenCalledTimes(1)
    expect(requestTerminalFocus).toHaveBeenCalledWith('t1')
    expect(placeEntryRef).toHaveBeenCalledExactlyOnceWith('terminal', { kind: 'terminal', key: 't1' })
    expect(sessions.get('t1')?.input).toHaveBeenCalledWith('ls -l\n')
    expect(summonRef).not.toHaveBeenCalled()
  })

  it('⑥ 脚本自己带了末尾换行就**不补第二个**', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'ls\n', sessionId: 's1' })
    expect(sessions.get('t1')?.input).toHaveBeenCalledWith('ls\n')
  })
})

describe('每会话一格运行终端', () => {
  it('② 同一条会话第二次运行:复用那一格,不再建;并且把它亮出来', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'a', sessionId: 's1' })
    landLastTerminal()

    await runScriptInTerminal({ shell: 'bash', script: 'b', sessionId: 's1' })
    expect(createTerminalTab).toHaveBeenCalledTimes(1)
    expect(sessions.get('t1')?.input).toHaveBeenNthCalledWith(2, 'b\n')
    expect(summonRef).toHaveBeenCalledWith({ kind: 'terminal', key: 't1' }, 'reveal')
  })

  it('③ 那一格 `exited` 之后再运行 → 新开一格(不往尸体里写)', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'a', sessionId: 's1' })
    landLastTerminal()
    sessions.get('t1')!.state = 'exited'

    await runScriptInTerminal({ shell: 'bash', script: 'b', sessionId: 's1' })
    expect(createTerminalTab).toHaveBeenCalledTimes(2)
    expect(sessions.get('t2')?.input).toHaveBeenCalledWith('b\n')
  })

  it('③\' 那一格被人从拼贴台关掉(树上没了)→ 同样新开一格', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'a', sessionId: 's1' })
    await runScriptInTerminal({ shell: 'bash', script: 'b', sessionId: 's1' })
    expect(createTerminalTab).toHaveBeenCalledTimes(2)
  })

  it('④ 不同会话各一格', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'a', sessionId: 's1' })
    landLastTerminal()
    await runScriptInTerminal({ shell: 'bash', script: 'b', sessionId: 's2' })
    landLastTerminal()

    expect(createTerminalTab).toHaveBeenCalledTimes(2)
    expect(sessions.get('t1')?.input).toHaveBeenCalledWith('a\n')
    expect(sessions.get('t2')?.input).toHaveBeenCalledWith('b\n')
  })

  it('没有会话时按文档目录分格,两份文档各一格', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'a', baseDir: '/x' })
    landLastTerminal()
    await runScriptInTerminal({ shell: 'bash', script: 'b', baseDir: '/y' })
    landLastTerminal()
    expect(createTerminalTab).toHaveBeenCalledTimes(2)

    await runScriptInTerminal({ shell: 'bash', script: 'c', baseDir: '/x' })
    expect(createTerminalTab).toHaveBeenCalledTimes(2)
  })
})

describe('去哪个目录', () => {
  it('⑤ 会话绑了目录 → 新终端开在那个目录里', async () => {
    sessionRows = [{ id: 's1', projectId: '/repo/app' }]
    await runScriptInTerminal({ shell: 'bash', script: 'ls', sessionId: 's1' })
    expect(createTerminalTab).toHaveBeenCalledWith('/repo/app')
  })

  it('会话没绑目录 → 退到文档所在目录', async () => {
    sessionRows = [{ id: 's1' }]
    await runScriptInTerminal({ shell: 'bash', script: 'ls', sessionId: 's1', baseDir: '/doc' })
    expect(createTerminalTab).toHaveBeenCalledWith('/doc')
  })

  it('两样都答不出 → **不给 cwd**,让后端按自己那条 spawn 规矩落地', async () => {
    await runScriptInTerminal({ shell: 'bash', script: 'ls' })
    expect(createTerminalTab).toHaveBeenCalledWith(undefined)
  })
})
