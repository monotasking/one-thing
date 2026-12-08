import { useState } from 'react'
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ErrorBoundary } from '../ErrorBoundary'
import { Button } from '../../ui/Button'
import { __resetLogForTests } from '../../services/log'
import { dumpCrashes } from '../../services/crash'
import { useStageStore } from '../../stage/store'

let quiet: ReturnType<typeof vi.spyOn>
beforeAll(() => {
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterAll(() => quiet.mockRestore())

beforeEach(() => {
  __resetLogForTests()
  useStageStore.setState({ locale: 'zh' })
})

function Bomb({ boom, label }: { boom: boolean; label: string }) {
  if (boom) throw new Error(`${label} 炸了`)
  return <div data-testid={`alive-${label}`}>{label} 活着</div>
}

const gate = { fail: true }

function Gated() {
  if (gate.fail) throw new Error('闸关着')
  return <div data-testid="gated-ok">通了</div>
}

function Stateful() {
  const [n, setN] = useState(0)
  if (gate.fail) throw new Error('攒完状态才炸')
  return (
    <Button data-testid="bump" onClick={() => setN(n + 1)}>
      {`n=${n}`}
    </Button>
  )
}

describe('分区错误边界', () => {
  it('炸掉的那一界出错误卡,**兄弟面板照常活着**', () => {
    render(
      <>
        <ErrorBoundary where="files">
          <Bomb boom label="files" />
        </ErrorBoundary>
        <ErrorBoundary where="terminal">
          <Bomb boom={false} label="terminal" />
        </ErrorBoundary>
      </>,
    )
    expect(screen.getByTestId('error-card-files')).toBeTruthy()
    expect(screen.getByTestId('alive-terminal')).toBeTruthy()
    expect(screen.queryByTestId('error-card-terminal')).toBeNull()
  })

  it('错误卡带齐三要素:说人话的标题 / 哪错了 / 怎么办', () => {
    render(
      <ErrorBoundary where="browser">
        <Bomb boom label="browser" />
      </ErrorBoundary>,
    )
    const card = screen.getByTestId('error-card-browser')
    expect(card.getAttribute('role')).toBe('alert')
    expect(card.textContent).toContain('这块崩了')
    expect(card.textContent).toContain('browser')
    expect(screen.getByTestId('error-retry-browser')).toBeTruthy()
    expect(card.textContent).toContain('技术细节')
    expect(card.querySelector('pre')?.textContent).toContain('browser 炸了')
  })

  it('重试**重挂**那一界:故障排除之后点一下就回来了', () => {
    gate.fail = true
    render(
      <ErrorBoundary where="gated">
        <Gated />
      </ErrorBoundary>,
    )
    expect(screen.getByTestId('error-card-gated')).toBeTruthy()

    fireEvent.click(screen.getByTestId('error-retry-gated'))
    expect(screen.getByTestId('error-card-gated')).toBeTruthy()

    gate.fail = false
    fireEvent.click(screen.getByTestId('error-retry-gated'))
    expect(screen.getByTestId('gated-ok')).toBeTruthy()
    expect(screen.queryByTestId('error-card-gated')).toBeNull()
  })

  it('重试后子树的 state 回到初始值 —— 攒下的坏状态不会被带过来', () => {
    gate.fail = false
    render(
      <ErrorBoundary where="stateful">
        <Stateful />
      </ErrorBoundary>,
    )
    fireEvent.click(screen.getByTestId('bump'))
    fireEvent.click(screen.getByTestId('bump'))
    expect(screen.getByTestId('bump').textContent).toBe('n=2')

    gate.fail = true
    fireEvent.click(screen.getByTestId('bump'))
    expect(screen.getByTestId('error-card-stateful')).toBeTruthy()

    gate.fail = false
    fireEvent.click(screen.getByTestId('error-retry-stateful'))
    expect(screen.getByTestId('bump').textContent).toBe('n=0')
  })

  it('没崩的时候边界**不生成任何 DOM 节点**(带 key 的 Fragment,不是 div)', () => {
    const { container } = render(
      <ErrorBoundary where="plain">
        <span data-testid="only-child">x</span>
      </ErrorBoundary>,
    )
    expect(container.firstElementChild?.tagName).toBe('SPAN')
    expect(container.children).toHaveLength(1)
  })

  it('捕获同时记一条崩溃日志,where 与组件栈都在', () => {
    render(
      <ErrorBoundary where="settings">
        <Bomb boom label="settings" />
      </ErrorBoundary>,
    )
    const crashes = dumpCrashes()
    expect(crashes).toHaveLength(1)
    expect(crashes[0].ns).toBe('crash.boundary')
    expect(crashes[0].msg).toContain('settings 炸了')
    expect(crashes[0].args[0]).toContain('"where":"settings"')
  })

  it('错误卡跟着 locale 走 —— 英文环境不该冒出中文', () => {
    useStageStore.setState({ locale: 'en' })
    render(
      <ErrorBoundary where="diff">
        <Bomb boom label="diff" />
      </ErrorBoundary>,
    )
    expect(screen.getByTestId('error-card-diff').textContent).toContain('This part crashed')
  })
})
