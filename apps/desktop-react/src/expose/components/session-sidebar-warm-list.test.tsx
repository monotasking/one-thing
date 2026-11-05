import { act, cleanup, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWarmHiddenList } from './session-sidebar-warm-list'

function List({ shown, orderKey }: { shown: boolean; orderKey: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useWarmHiddenList(ref, shown, orderKey)
  return <div ref={ref} data-testid="list" />
}

const warming = () => screen.getByTestId('list').hasAttribute('data-warming')

describe('useWarmHiddenList', () => {
  let idle: Array<() => void>
  let frames: Array<() => void>
  let fonts: EventTarget

  const runIdle = () => act(() => idle.splice(0).forEach((run) => run()))
  const runFrames = (count: number) => {
    for (let i = 0; i < count; i += 1) act(() => frames.splice(0).forEach((run) => run()))
  }

  beforeEach(() => {
    idle = []
    frames = []
    fonts = new EventTarget()
    vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run))
    vi.stubGlobal('cancelIdleCallback', () => idle.splice(0))
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
    vi.stubGlobal('cancelAnimationFrame', () => frames.splice(0))
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'fonts')
  })

  it('不在场的列表空闲时解锁几帧再锁回去,同一份内容只排一次', () => {
    const { rerender } = render(<List shown={false} orderKey="a" />)
    expect(warming()).toBe(false)
    runIdle()
    expect(warming()).toBe(true)
    runFrames(3)
    expect(warming()).toBe(true)
    runFrames(1)
    expect(warming()).toBe(false)
    rerender(<List shown={false} orderKey="a" />)
    expect(idle).toHaveLength(0)
  })

  it('在场的列表不排;显示过的内容收起来之后不再排', () => {
    const { rerender } = render(<List shown orderKey="a" />)
    expect(idle).toHaveLength(0)
    rerender(<List shown={false} orderKey="a" />)
    expect(idle).toHaveLength(0)
  })

  it('不在场时顺序变了重排一次', () => {
    const { rerender } = render(<List shown={false} orderKey="a" />)
    runIdle()
    runFrames(4)
    rerender(<List shown={false} orderKey="b" />)
    expect(idle).toHaveLength(1)
    runIdle()
    expect(warming()).toBe(true)
  })

  it('不在场时字体加载完重排一次', () => {
    render(<List shown={false} orderKey="a" />)
    runIdle()
    runFrames(4)
    act(() => void fonts.dispatchEvent(new Event('loadingdone')))
    expect(idle).toHaveLength(1)
    runIdle()
    expect(warming()).toBe(true)
  })

  it('排到一半被切到前台:摘掉标记,不留半截', () => {
    const { rerender } = render(<List shown={false} orderKey="a" />)
    runIdle()
    runFrames(1)
    rerender(<List shown orderKey="a" />)
    expect(warming()).toBe(false)
    expect(frames).toHaveLength(0)
  })

  it('还没轮到空闲就又变了:上一次取消,只排最新那一份', () => {
    const { rerender } = render(<List shown={false} orderKey="a" />)
    rerender(<List shown={false} orderKey="b" />)
    expect(idle).toHaveLength(1)
  })
})
