import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { READOUT_TICK_MS, TailSlot } from '../TailSlot'
import { EXIT_MS } from '../../../components/motion'
import { configureComposerSink } from '../../../composer/sink'
import { useStageStore } from '../../../stage/store'


const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../TailSlot.module.css'),
  'utf-8',
).replace(/\/\*[\s\S]*?\*\//g, '')

const slot = () => screen.getByTestId('chat-tail-slot')

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  configureComposerSink(undefined)
  document.documentElement.removeAttribute('data-motion-tier')
})

describe('② UI 生命状态:空 / 在跑 / 收场中', () => {
  it('空:里面什么都不挂载,整格 inert + aria-hidden,**但它在**(高度照占)', () => {
    render(<TailSlot pinned sessionId="s" running={false} />)
    expect(slot().getAttribute('data-face')).toBe('idle')
    expect(slot().hasAttribute('inert')).toBe(true)
    expect(slot().getAttribute('aria-hidden')).toBe('true')
    expect(screen.queryByTestId('chat-streaming')).toBeNull()
    expect(screen.queryByTestId('chat-readout')).toBeNull()
  })

  it('在跑:光标 + 读数 + 停止,**没有第二张脸**', () => {
    render(<TailSlot pinned sessionId="s" running startedAt={Date.now()} />)
    expect(slot().getAttribute('data-face')).toBe('run')
    expect(slot().hasAttribute('inert')).toBe(false)
    expect(screen.getByTestId('chat-streaming')).toBeTruthy()
    expect(screen.getByTestId('chat-readout')).toBeTruthy()
    expect(screen.getByTestId('chat-stop')).toBeTruthy()
    expect(screen.queryByTestId('waiting-seam')).toBeNull()
    expect(screen.getAllByTestId('chat-streaming')).toHaveLength(1)
  })

  it('等待期与出字期**是同一棵树** —— 这一格不认识「还没出字」这件事', () => {
    const start = Date.now()
    const view = render(<TailSlot pinned sessionId="s" running startedAt={start} />)
    const indicatorBefore = slot().firstElementChild!.firstElementChild!.outerHTML
    const cursorBefore = screen.getByTestId('chat-streaming')
    const stopBefore = screen.getByTestId('chat-stop')
    view.rerender(<TailSlot pinned sessionId="s" running startedAt={start} lastActivityAt={start + 500} />)
    expect(slot().getAttribute('data-face')).toBe('run')
    expect(slot().firstElementChild!.firstElementChild!.outerHTML).toBe(indicatorBefore)
    expect(screen.getByTestId('chat-streaming')).toBe(cursorBefore)
    expect(screen.getByTestId('chat-stop')).toBe(stopBefore)
  })

  it('没有起点:画光标不画读数(不编一个出来)', () => {
    render(<TailSlot pinned sessionId="s" running />)
    expect(screen.getByTestId('chat-streaming')).toBeTruthy()
    expect(screen.queryByTestId('chat-readout')).toBeNull()
  })
})

describe('② 收场:先淡出,播完才卸载(裁定 C)', () => {
  it('收场那一刻内容还在、整格已经 inert,读数**冻住**', () => {
    vi.useFakeTimers()
    try {
      const start = Date.now()
      const view = render(
        <TailSlot pinned sessionId="s" running startedAt={start} lastActivityAt={start} />,
      )
      act(() => {
        vi.advanceTimersByTime(3_000)
      })
      const frozen = screen.getByTestId('chat-readout').textContent
      view.rerender(<TailSlot pinned sessionId="s" running={false} />)
      expect(slot().getAttribute('data-face')).toBe('leaving')
      expect(screen.getByTestId('chat-streaming')).toBeTruthy()
      expect(slot().hasAttribute('inert')).toBe(true)
      expect(slot().getAttribute('aria-hidden')).toBe('true')
      act(() => {
        vi.advanceTimersByTime(READOUT_TICK_MS + 10)
      })
      expect(EXIT_MS).toBeGreaterThan(READOUT_TICK_MS)
      expect(screen.getByTestId('chat-readout').textContent).toBe(frozen)
    } finally {
      vi.useRealTimers()
    }
  })

  it('播完就卸载 —— 那一格回到空,但格子还在', () => {
    vi.useFakeTimers()
    try {
      const view = render(<TailSlot pinned sessionId="s" running startedAt={Date.now()} />)
      view.rerender(<TailSlot pinned sessionId="s" running={false} />)
      act(() => {
        vi.advanceTimersByTime(EXIT_MS + 10)
      })
      expect(slot().getAttribute('data-face')).toBe('idle')
      expect(screen.queryByTestId('chat-streaming')).toBeNull()
      expect(screen.queryByTestId('chat-readout')).toBeNull()
      expect(slot()).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('淡出播到一半又开了新一轮:**直接回到在跑那张脸**,不经过空态', () => {
    vi.useFakeTimers()
    try {
      const view = render(<TailSlot pinned sessionId="s" running startedAt={1_000} />)
      const cursorBefore = screen.getByTestId('chat-streaming')
      view.rerender(<TailSlot pinned sessionId="s" running={false} />)
      act(() => {
        vi.advanceTimersByTime(Math.floor(EXIT_MS / 2))
      })
      expect(slot().getAttribute('data-face')).toBe('leaving')
      view.rerender(<TailSlot pinned sessionId="s" running startedAt={2_000} />)
      expect(slot().getAttribute('data-face')).toBe('run')
      expect(slot().hasAttribute('inert')).toBe(false)
      expect(screen.getByTestId('chat-streaming')).toBe(cursorBefore)
      act(() => {
        vi.advanceTimersByTime(EXIT_MS * 2)
      })
      expect(slot().getAttribute('data-face')).toBe('run')
    } finally {
      vi.useRealTimers()
    }
  })

  it('动效档「无」:没有淡出这一段,当场卸载', () => {
    vi.useFakeTimers()
    try {
      document.documentElement.setAttribute('data-motion-tier', 'none')
      const view = render(<TailSlot pinned sessionId="s" running startedAt={Date.now()} />)
      view.rerender(<TailSlot pinned sessionId="s" running={false} />)
      expect(slot().getAttribute('data-face')).toBe('idle')
      expect(screen.queryByTestId('chat-streaming')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('挂载时就不在跑的那一次**不播**淡出(否则每片叶开屏先播一段没人要的)', () => {
    render(<TailSlot pinned sessionId="s" running={false} />)
    expect(slot().getAttribute('data-face')).toBe('idle')
  })
})

describe('③ 交互状态:停止打给的是这一格自己那条会话', () => {
  it('停止走 composerSink().abort(sessionId) —— 分屏下停不到隔壁去', () => {
    const stopped: string[] = []
    configureComposerSink({
      send: () => true,
      notice: () => undefined,
      abort: (id) => {
        stopped.push(id ?? '')
      },
      startSession: async () => undefined,
    })
    render(<TailSlot pinned sessionId="leaf-b" running startedAt={Date.now()} />)
    fireEvent.click(screen.getByTestId('chat-stop'))
    expect(stopped).toEqual(['leaf-b'])
  })
})

describe('样式表:那一格的高与里面此刻有没有东西无关', () => {
  it('高度取自 token,不是排出来的', () => {
    expect(css).toMatch(/\.spacer\s*\{[^}]*block-size:\s*var\(--tail-slot-h\)/)
    expect(css).not.toMatch(/\.spacer\s*\{[^}]*min-block-size/)
    expect(css).toMatch(/\.overlayRow\s*\{[^}]*block-size:\s*var\(--tail-slot-h\)/)
  })

  it('那一层贴的是滚动容器同一格让位,不是抄来的第二份数', () => {
    expect(css).toMatch(/\.overlay\s*\{[^}]*bottom:\s*var\(--chat-bottom-inset\)/)
    expect(css).not.toMatch(/--composer-gap/)
  })

  it('sticky 那条规则已退役(P1c 的对象不在了)', () => {
    expect(css).not.toMatch(/position:\s*sticky/)
  })

  it('那一层留着与滚动容器同一条槽(左缘对得上正文列的全部理由)', () => {
    const rule = /\.overlay\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/overflow:\s*hidden/)
    expect(rule).toMatch(/scrollbar-gutter:\s*stable both-edges/)
  })

  it('淡出只改 opacity,**不**从布局里摘掉、也不碰那一格的高', () => {
    const rule = /\.body\[data-leaving\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/opacity:\s*0/)
    expect(rule).toMatch(/transition:\s*opacity var\(--dur-exit\)/)
    expect(rule).not.toMatch(/display\s*:/)
    expect(rule).not.toMatch(/visibility\s*:/)
    expect(rule).not.toMatch(/block-size|height/)
  })

  it('过渡只长在淡出那一态上,`.body` 自己不带 transition', () => {
    const base = /\.body\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(base).not.toMatch(/transition/)
    expect(base).not.toMatch(/opacity/)
  })

  it('两张脸那一套已经没有了', () => {
    expect(css).not.toMatch(/grid-area/)
    expect(css).not.toMatch(/data-on/)
  })

  it('两档降级都在(动效档「无」与系统 reduced-motion),淡出也跟着摊平', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
    expect(css).toMatch(/:root\[data-motion-tier='none'\] \.cursor/)
    expect(css).toMatch(/:root\[data-motion-tier='none'\] \.body\[data-leaving\]/)
  })
})
