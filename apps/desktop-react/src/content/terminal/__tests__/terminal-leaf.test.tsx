import { StrictMode, Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen as dom, waitFor } from '@testing-library/react'
import { contentKindOf } from '../../../workbench/kinds'
import { stageLauncherOf } from '../../../stage/launchers'
import { FOCUS_SCOPES } from '../../../focus/scopes'
import { findItem } from '../../../stage/items'
import { configureTerminalPort } from '../../../data/terminal-port'
import {
  configureTerminalScreenFactory,
  peekTerminalSession,
  requestTerminalFocus,
  resetTerminalRegistry,
  takeTerminalFocusRequest,
} from '../registry'
import { resetTerminalMemory, rememberTerminalCwd, terminalCwdOf } from '../terminal-memory'
import { TerminalLeaf } from '../TerminalLeaf'
import { TERMINAL_KIND } from '../terminal-ref'
import { en } from '../../../i18n/en'
import { zh } from '../../../i18n/zh'
import type { TerminalPort } from '../../../data/terminal-port'
import type { TerminalScreen } from '../screen'
import '../../kinds/terminal'
import '../../terminal-launcher'


function fakeScreen(find?: Partial<TerminalScreen>): TerminalScreen {
  return {
    element: document.createElement('div'),
    cols: 80,
    rows: 24,
    write: (_data, done) => done?.(),
    fit: () => null,
    resize: () => {},
    onData: () => {},
    onTitleChange: () => {},
    find: () => true,
    clearFind: () => {},
    onFindResults: () => {},
    refreshFace: () => {},
    attachKeyGuard: () => {},
    focusScreen: () => {},
    dispose: () => {},
    ...find,
  }
}

type Attach = Awaited<ReturnType<TerminalPort['attach']>>

function portWith(attach: Attach): TerminalPort {
  let onExit: ((fact: { terminalId: string; exitCode: number | null }) => void) | undefined
  const port: TerminalPort & { exit(code: number | null): void } = {
    ready: () => Promise.resolve(undefined),
    create: () => Promise.resolve({ success: false }),
    list: () => Promise.resolve({ success: true, terminals: [] }),
    write: () => Promise.resolve({ success: true }),
    resize: () => Promise.resolve({ success: true }),
    kill: () => Promise.resolve({ success: true }),
    attach: () => Promise.resolve(attach),
    ack: () => Promise.resolve({ success: true }),
    onData: () => () => {},
    onExit: (cb) => {
      onExit = cb
      return () => {
        onExit = undefined
      }
    },
    exit: (code) => onExit?.({ terminalId: 't1', exitCode: code }),
  }
  return port
}

const live: Attach = {
  success: true,
  info: { id: 't1', title: 'zsh', cwd: '/tmp/w', shell: '/bin/zsh', cols: 80, rows: 24, createdAt: 0 },
  chunks: [],
  lastSeq: 0,
  generation: 1,
}

class SilentResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = SilentResizeObserver
  configureTerminalScreenFactory(fakeScreen)
  resetTerminalMemory()
})

afterEach(() => {
  resetTerminalRegistry()
  configureTerminalPort(undefined)
  configureTerminalScreenFactory(undefined)
  resetTerminalMemory()
})

describe('状态条三档文案', () => {
  it('live:整行不画(没有消息就不占地方)', async () => {
    configureTerminalPort(portWith(live))
    render(<TerminalLeaf id="t1" />)
    await waitFor(() => expect(dom.getByTestId('terminal-leaf').dataset.terminalState).toBe('live'))
    expect(dom.queryByTestId('terminal-status')).toBeNull()
  })

  it('dead(重启后账上残留):「已结束」+「再开一个」', async () => {
    configureTerminalPort(portWith({ success: false, error: '没有这格终端' }))
    render(<TerminalLeaf id="t1" />)
    await waitFor(() => expect(dom.getByTestId('terminal-leaf').dataset.terminalState).toBe('dead'))
    expect(dom.getByTestId('terminal-status').textContent).toContain(en['terminal.dead'])
    expect(dom.getByTestId('terminal-status-action').textContent).toContain(
      en['terminal.openAnother'],
    )
    expect(dom.getByTestId('terminal-error').textContent).toContain('没有这格终端')
  })

  it('exited:「进程已退出(code)」+「再开一个」,屏幕保留', async () => {
    const port = portWith(live) as TerminalPort & { exit(code: number | null): void }
    configureTerminalPort(port)
    render(<TerminalLeaf id="t1" />)
    await waitFor(() => expect(dom.getByTestId('terminal-leaf').dataset.terminalState).toBe('live'))
    port.exit(130)
    await waitFor(() =>
      expect(dom.getByTestId('terminal-leaf').dataset.terminalState).toBe('exited'),
    )
    expect(dom.getByTestId('terminal-status').textContent).toContain('130')
    expect(dom.getByTestId('terminal-screen-host').childElementCount).toBe(1)
  })
})

describe('落焦点名条', () => {
  it('被丢掉的那一次渲染不带走条子:同一个 Suspense 边界里有兄弟挂起,放行之后这一格照样拿到键盘', async () => {
    configureTerminalPort(portWith(live))
    const focusScreen = vi.fn()
    configureTerminalScreenFactory(() => fakeScreen({ focusScreen }))
    let release: () => void = () => {}
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    let ready = false
    void pending.then(() => {
      ready = true
    })
    function Sibling() {
      if (!ready) throw pending
      return null
    }
    requestTerminalFocus('t1')
    render(
      <Suspense fallback={null}>
        <TerminalLeaf id="t1" />
        <Sibling />
      </Suspense>,
    )
    expect(dom.queryByTestId('terminal-leaf')).toBeNull()
    await act(async () => {
      release()
      await pending
    })
    await waitFor(() => expect(dom.getByTestId('terminal-leaf')).toBeTruthy(), { timeout: 3_000 })
    await waitFor(() => expect(focusScreen).toHaveBeenCalled())
    expect(takeTerminalFocusRequest('t1')).toBe(false)
  })

  it('<StrictMode> 双渲染下条子不丢:点过名的那一格挂上来就把键盘交给屏幕,提交之后条子才取走', async () => {
    configureTerminalPort(portWith(live))
    const focusScreen = vi.fn()
    configureTerminalScreenFactory(() => fakeScreen({ focusScreen }))
    requestTerminalFocus('t1')
    render(
      <StrictMode>
        <TerminalLeaf id="t1" />
      </StrictMode>,
    )
    await waitFor(() => expect(focusScreen).toHaveBeenCalled())
    expect(dom.getByTestId('terminal-leaf').contains(document.activeElement)).toBe(true)
    expect(takeTerminalFocusRequest('t1')).toBe(false)
  })

  it('没被点过名的那一格(布局恢复时冒出来的)不抢焦点', async () => {
    configureTerminalPort(portWith(live))
    const focusScreen = vi.fn()
    configureTerminalScreenFactory(() => fakeScreen({ focusScreen }))
    render(
      <StrictMode>
        <TerminalLeaf id="t1" />
      </StrictMode>,
    )
    await waitFor(() => expect(dom.getByTestId('terminal-leaf').dataset.terminalState).toBe('live'))
    expect(focusScreen).not.toHaveBeenCalled()
    expect(dom.getByTestId('terminal-leaf').contains(document.activeElement)).toBe(false)
  })
})

describe('两处登记', () => {
  it('内容种类:单例、space 级、进得了全屏、激活就把焦点交给 `terminal` 作用域', () => {
    const kind = contentKindOf(TERMINAL_KIND)
    expect(kind).toBeTruthy()
    expect(kind!.singleton).toBe(true)
    expect(kind!.level).toBe('space')
    expect(kind!.fullable).toBe(true)
    expect(kind!.focusInto).toBe('terminal')
    expect(typeof kind!.dispose).toBe('function')
    expect(kind!.beforeClose).toBeUndefined()
  })

  it('启动瓦:四口齐,而且 `residentKind` 指着自己那一种', () => {
    const launcher = stageLauncherOf('terminal')
    expect(launcher).toBeTruthy()
    expect(typeof launcher!.open).toBe('function')
    expect(typeof launcher!.dragRef).toBe('function')
    expect(launcher!.residentKind).toBe(TERMINAL_KIND)
    expect(launcher!.MenuRows).toBeTruthy()
  })

  it('瓦表上那一行出厂落**底架**(记忆压过它,那是形态机的事)', () => {
    expect(findItem('terminal')?.defaultPlacement).toEqual({ kind: 'edge', side: 'bottom' })
  })

  it('作用域声明三件:region 档、答一条命令 + 认领五个键、**不认 Esc**(Esc 是 PTY 的键)', () => {
    expect(FOCUS_SCOPES.terminal.kind).toBe('region')
    expect(FOCUS_SCOPES.terminal.answers?.map((a) => a.command)).toEqual(['view.find'])
    expect(FOCUS_SCOPES.terminal.claims?.length).toBe(4)
    expect(FOCUS_SCOPES.terminal.passThrough).toBeUndefined()
    expect(zh[FOCUS_SCOPES.terminal.labelKey]).toBeTruthy()
    expect(en[FOCUS_SCOPES.terminal.labelKey]).toBeTruthy()
  })
})

describe('cwd 小账本', () => {
  it('记 → 取 → 忘;同一个 id 覆盖不重复长', () => {
    rememberTerminalCwd('a', '/one')
    rememberTerminalCwd('a', '/two')
    expect(terminalCwdOf('a')).toBe('/two')
    resetTerminalMemory()
    expect(terminalCwdOf('a')).toBeUndefined()
  })

  it('封顶 32 条,先进先出', () => {
    for (let i = 0; i < 40; i += 1) rememberTerminalCwd(`t${i}`, `/d${i}`)
    expect(terminalCwdOf('t0')).toBeUndefined()
    expect(terminalCwdOf('t39')).toBe('/d39')
    expect(terminalCwdOf('t8')).toBe('/d8')
  })
})

describe('查找行', () => {
  async function mounted(screen?: Partial<TerminalScreen>) {
    configureTerminalScreenFactory(() => fakeScreen(screen))
    configureTerminalPort(portWith(live))
    render(<TerminalLeaf id="t1" />)
    await waitFor(() => expect(dom.getByTestId('terminal-leaf').dataset.terminalState).toBe('live'))
    const session = peekTerminalSession('t1')
    expect(session).toBeTruthy()
    return session!
  }

  it('关:整行不画', async () => {
    await mounted()
    expect(dom.queryByTestId('terminal-find')).toBeNull()
  })

  it('开无输入:行在、读数不画、两颗钮禁着(禁令区:不给一颗按了没用的钮)', async () => {
    const session = await mounted()
    session.openFind()
    await waitFor(() => expect(dom.getByTestId('terminal-find')).toBeTruthy())
    expect(dom.queryByTestId('terminal-find-count')).toBeNull()
    expect((dom.getByTestId('terminal-find-prev') as HTMLButtonElement).disabled).toBe(true)
    expect((dom.getByTestId('terminal-find-next') as HTMLButtonElement).disabled).toBe(true)
  })

  it('开有命中:读数「3/17」', async () => {
    let report: ((r: { index: number; count: number }) => void) | undefined
    const session = await mounted({
      onFindResults: (cb) => {
        report = cb
      },
    })
    session.openFind()
    session.setFindQuery('err')
    report?.({ index: 2, count: 17 })
    await waitFor(() =>
      expect(dom.getByTestId('terminal-find-count').textContent).toBe('3/17'),
    )
  })

  it('开零命中:读数写「0」,**什么都不弹**', async () => {
    const session = await mounted({ find: () => false })
    session.openFind()
    session.setFindQuery('nope')
    await waitFor(() => expect(dom.getByTestId('terminal-find-count').textContent).toBe('0'))
  })

  it('那颗 × 收起这一行(Esc 走的是同一只 `closeFind`)', async () => {
    const session = await mounted()
    session.openFind()
    await waitFor(() => expect(dom.getByTestId('terminal-find')).toBeTruthy())
    dom.getByTestId('terminal-find-close').click()
    await waitFor(() => expect(dom.queryByTestId('terminal-find')).toBeNull())
  })
})

