import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useStageStore } from '../../../stage/store'
import { chatSources } from '../../../data/chat-source'
import type { BlockCtx } from '../../blocks/registry'
import type { ProjectedToolCall } from '../../model/segments'
import { presentToolCard } from '../../assemble/present'
import { ToolCard, ToolStatusHead } from '../ToolCard'
import { CARD_FLIP_MS } from '../../../components/motion'
import { cardHeights } from '../card-heights'
import { GeometryReportContext, type UserToggle } from '../../geometry-report'


vi.mock('../../code/highlight', () => ({
  loadHighlighter: () => Promise.resolve(undefined),
  highlight: () => undefined,
  HIGHLIGHT_THEME: 'onething-light',
  resetHighlighterForTest: () => undefined,
}))

const T0 = 1_700_000_000_000
const ctx: BlockCtx = { messageId: 'a1', streaming: false }

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

afterEach(() => {
  vi.useRealTimers()
})

function call(
  id: string,
  toolName = 'read',
  patch: Record<string, unknown> = {},
): ProjectedToolCall {
  return {
    id,
    toolId: toolName,
    toolName,
    arguments: toolName === 'bash' ? { command: `cmd-${id}` } : { path: `${id}.ts` },
    status: 'completed',
    timestamp: T0,
    ...patch,
  } as unknown as ProjectedToolCall
}

async function draw(calls: ProjectedToolCall[], options: { expandSingle?: boolean } = {}) {
  const view = render(<ToolCard card={presentToolCard(calls)} ctx={ctx} />)
  await act(async () => undefined)
  if (calls.length === 1 && options.expandSingle !== false) {
    const head = headOf(view.container)
    if (head) await act(async () => { fireEvent.click(head) })
  }
  return view
}

const open = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

const rowOf = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-call-id="${id}"]`) as HTMLElement

const visibleRows = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-call-id]')).filter(
    (row) => !row.hasAttribute('hidden'),
  )

const headOf = (container: HTMLElement) =>
  container.querySelector('[data-tool-head]') as HTMLElement | null


describe('工具头只有一行:进行中只报状态,收场后才写做了几条', () => {
  const drawCard = (
    calls: ProjectedToolCall[],
    state: { running?: boolean; thinking?: boolean },
    extra: Partial<BlockCtx> = {},
  ) => {
    const card = { ...presentToolCard(calls), ...state }
    return render(<ToolCard card={card} ctx={{ ...ctx, streaming: state.running === true, ...extra }} />)
  }
  const titleOf = (container: HTMLElement) =>
    container.querySelector('[data-tool-head-title]')?.textContent
  const shimmering = (container: HTMLElement) =>
    container.querySelector('[data-tool-head-shimmer]')?.hasAttribute('data-shimmer')

  it('有一步在跑:写在做什么和这一步的命令,不写运行了几条,并且流光', () => {
    const { container } = drawCard(
      [call('c1', 'bash', { status: 'executing', arguments: { command: 'ls -la' } })],
      { running: true },
    )
    expect(titleOf(container)).toBe('正在运行命令 · ls -la')
    expect(shimmering(container)).toBe(true)
    expect(headOf(container)!.textContent).not.toContain('运行了')
  })

  it('两步之间没有在跑的:写「等待响应」并流光,不写读了几个,也不提前写耗时和失败', () => {
    const { container } = drawCard(
      [call('c1', 'read', { durationMs: 500 }), call('c2', 'read', { status: 'failed', error: '炸了' })],
      { running: true },
    )
    expect(titleOf(container)).toBe('等待响应')
    expect(shimmering(container)).toBe(true)
    const text = headOf(container)!.textContent ?? ''
    expect(text).not.toContain('读取了')
    expect(text).not.toContain('0.5s')
    expect(text).not.toContain('失败')
    expect(headOf(container)!.getAttribute('data-tool-tone')).toBe('busy')
  })

  it('这一组之后模型在思考:头写「思考中」', () => {
    const { container } = drawCard([call('c1', 'read')], { running: true, thinking: true })
    expect(titleOf(container)).toBe('思考中')
    expect(shimmering(container)).toBe(true)
  })

  it('外面判这一组已经收场(后面接了正文):消息还在流也写读了几个', () => {
    const card = { ...presentToolCard([call('c1', 'read')]), running: true, thinking: true }
    const { container } = render(<ToolCard card={card} ctx={{ ...ctx, streaming: true }} settled />)
    expect(titleOf(container)).toBe('读取了 1 个文件')
    expect(shimmering(container)).toBe(false)
  })

  it('收场之后只写做了几条,不写耗时', () => {
    const { container } = drawCard(
      [call('c1', 'read', { durationMs: 500, arguments: { path: 'a.ts' } })],
      { running: false },
    )
    expect(titleOf(container)).toBe('读取了 1 个文件')
    expect(headOf(container)!.textContent).toBe('读取了 1 个文件')
    expect(shimmering(container)).toBe(false)
  })

  it('取消的步单独写「已取消」,不算进失败', () => {
    const { container } = drawCard(
      [
        call('c1', 'read', { status: 'failed', error: '炸了' }),
        call('c2', 'read', { status: 'cancelled' }),
      ],
      { running: false },
    )
    const text = headOf(container)!.textContent ?? ''
    expect(text).toContain('1 失败')
    expect(text).toContain('1 已取消')
    expect(text).not.toContain('2 失败')
  })

  it('有一步在等授权:头写「等待你确认」,不流光,整组自己展开', () => {
    const asking = call('c9', 'bash', { status: 'executing', arguments: { command: 'rm -rf build' } })
    act(() => {
      chatSources.ensure('s1').store.setState({
        permissions: { c9: { toolCallId: 'c9', permissionId: 'p9', title: '运行命令', type: 'bash', permissionQueued: false, canRespond: true } },
      } as never)
    })
    const { container } = drawCard([asking], { running: true }, { sessionId: 's1' })
    expect(titleOf(container)).toBe('等待你确认')
    expect(shimmering(container)).toBe(false)
    expect(headOf(container)!.getAttribute('aria-expanded')).toBe('true')
    expect(visibleRows(container)).toHaveLength(1)
    act(() => {
      chatSources.ensure('s1').store.setState({ permissions: {} } as never)
    })
  })

  it('授权答完不会把用户已经展开的组收回去', () => {
    const asking = call('c8', 'bash', { status: 'executing', arguments: { command: 'make' } })
    act(() => {
      chatSources.ensure('s1').store.setState({
        permissions: { c8: { toolCallId: 'c8', permissionId: 'p8', title: '运行命令', type: 'bash', permissionQueued: false, canRespond: true } },
      } as never)
    })
    const { container } = drawCard([asking], { running: true }, { sessionId: 's1' })
    act(() => {
      chatSources.ensure('s1').store.setState({ permissions: {} } as never)
    })
    expect(headOf(container)!.getAttribute('aria-expanded')).toBe('true')
    expect(titleOf(container)).toBe('正在运行命令 · make')
  })
})

describe('头行换字是滚过去的,跑不满门槛的步不上头行', () => {
  const runningCard = (calls: ProjectedToolCall[], extra: Record<string, unknown> = {}) => (
    <ToolCard card={{ ...presentToolCard(calls), running: true, ...extra }} ctx={{ ...ctx, streaming: true }} />
  )
  const titleOf = (container: HTMLElement) =>
    container.querySelector('[data-tool-head] [data-tool-head-title]')?.textContent
  const rollOf = (container: HTMLElement) => container.querySelector('[data-tool-head] [data-roll]')

  it('收场的组第一次画出来不滚', () => {
    const { container } = render(<ToolCard card={presentToolCard([call('c1', 'read')])} ctx={ctx} />)
    expect(titleOf(container)).toBe('读取了 1 个文件')
    expect(rollOf(container)).toBeNull()
  })

  it('跑着的组第一次画出来从下面滚进来,上面那一格是空的且读屏不念', () => {
    const { container } = render(runningCard([call('c1', 'read')]))
    const roll = rollOf(container)!
    const prev = roll.querySelector('[aria-hidden="true"]')!
    expect(prev.textContent).toBe('')
    expect(titleOf(container)).toBe('等待响应')
  })

  it('换字时旧的一句留在上面滚走,新的一句在下面', () => {
    const view = render(runningCard([call('c1', 'read')]))
    view.rerender(runningCard([call('c1', 'read')], { thinking: true }))
    const roll = rollOf(view.container)!
    expect(roll.querySelector('[aria-hidden="true"]')!.textContent).toBe('等待响应')
    expect(titleOf(view.container)).toBe('思考中')
    view.rerender(runningCard([call('c1', 'read')], { running: false }))
    expect(rollOf(view.container)!.querySelector('[aria-hidden="true"]')!.textContent).toBe('思考中')
    expect(titleOf(view.container)).toBe('读取了 1 个文件')
  })

  it('每换一次字,滚的那一格都是新节点,浏览器才会从下面重新滚一遍', () => {
    const view = render(runningCard([call('c1', 'read')]))
    view.rerender(runningCard([call('c1', 'read')], { thinking: true }))
    const first = rollOf(view.container)
    view.rerender(runningCard([call('c1', 'read')], { running: false }))
    const second = rollOf(view.container)
    expect(second).not.toBeNull()
    expect(second).not.toBe(first)
    expect(view.container.querySelector('[data-tool-head]')).not.toBeNull()
  })

  it('刚开始不满 250ms 的步不上头行,头行留着原来那句;过了门槛才换上它', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const done = call('c1', 'read')
    const view = render(runningCard([done]))
    expect(titleOf(view.container)).toBe('等待响应')
    const fresh = call('c2', 'bash', { status: 'executing', startTime: T0 + 9_950, arguments: { command: 'ls -la' } })
    view.rerender(runningCard([done, fresh]))
    expect(titleOf(view.container)).toBe('等待响应')
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(titleOf(view.container)).toBe('正在运行命令 · ls -la')
  })

  it('组第一次画出来时第一步才刚开始:直接写这一步,不先写一句「等待响应」再换', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const fresh = call('c1', 'bash', { status: 'executing', startTime: T0 + 9_950, arguments: { command: 'ls -la' } })
    const { container } = render(runningCard([fresh]))
    expect(titleOf(container)).toBe('正在运行命令 · ls -la')
  })

  it('上一步刚收场、下一步还没满门槛:头行留着上一步那句,不闪回「等待响应」', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const first = call('c1', 'bash', { status: 'executing', startTime: T0 + 9_000, arguments: { command: 'make' } })
    const view = render(runningCard([first]))
    expect(titleOf(view.container)).toBe('正在运行命令 · make')
    const finished = call('c1', 'bash', { startTime: T0 + 9_000, durationMs: 1_000, arguments: { command: 'make' } })
    const next = call('c2', 'bash', { status: 'executing', startTime: T0 + 10_000, arguments: { command: 'make test' } })
    view.rerender(runningCard([finished, next]))
    expect(titleOf(view.container)).toBe('正在运行命令 · make')
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(titleOf(view.container)).toBe('正在运行命令 · make test')
  })

  it('换上去的步不会因为起点被改晚又退回原来那句', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const streaming = call('c1', 'bash', { status: 'input-streaming', timestamp: T0, arguments: { command: 'make' } })
    const view = render(runningCard([streaming]))
    expect(titleOf(view.container)).toBe('正在运行命令')
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(titleOf(view.container)).toBe('正在运行命令 · make')
    const executing = call('c1', 'bash', { status: 'executing', timestamp: T0, startTime: T0 + 10_000, arguments: { command: 'make' } })
    view.rerender(runningCard([executing]))
    expect(titleOf(view.container)).toBe('正在运行命令 · make')
  })

  it('同一步的命令逐片长出来:字原地长,不重滚;参数收齐也不滚;换成另一步才滚', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const streaming = (args: string) =>
      call('c1', 'bash', { status: 'input-streaming', timestamp: T0, streamingArgs: args })
    const settle = () =>
      act(() => {
        vi.advanceTimersByTime(2_000)
      })
    const view = render(runningCard([streaming('{"command":"npx vitest run src/pages')]))
    const first = rollOf(view.container)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    const early = titleOf(view.container)!
    expect('正在运行命令 · npx vitest run src/pages'.startsWith(early)).toBe(true)
    expect(early).not.toBe('正在运行命令 · npx vitest run src/pages')
    settle()
    expect(titleOf(view.container)).toBe('正在运行命令 · npx vitest run src/pages')
    view.rerender(runningCard([streaming('{"command":"npx vitest run src/pages/Login.test.tsx --coverage')]))
    settle()
    expect(titleOf(view.container)).toBe('正在运行命令 · npx vitest run src/pages/Login.test.tsx --coverage')
    expect(rollOf(view.container)).toBe(first)
    const executing = call('c1', 'bash', {
      status: 'executing',
      timestamp: T0,
      arguments: { command: 'npx vitest run src/pages/Login.test.tsx --coverage' },
    })
    view.rerender(runningCard([executing]))
    expect(rollOf(view.container)).toBe(first)
    const finished = call('c1', 'bash', { timestamp: T0, durationMs: 1_000, arguments: { command: 'npx vitest run' } })
    const next = call('c2', 'bash', { status: 'executing', timestamp: T0, arguments: { command: 'npm run lint' } })
    view.rerender(runningCard([finished, next]))
    expect(titleOf(view.container)).toBe('正在运行命令 · npm run lint')
    expect(rollOf(view.container)).not.toBe(first)
  })

  it('命令带 desc:头行从写参数到执行都念 desc,不念命令;行上仍是命令', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const settle = () =>
      act(() => {
        vi.advanceTimersByTime(2_000)
      })
    const streaming = (args: string) =>
      call('c1', 'bash', { status: 'input-streaming', timestamp: T0, arguments: {}, streamingArgs: args })
    const view = render(runningCard([streaming('{"desc":"跑登录页的测试"')]))
    settle()
    expect(titleOf(view.container)).toBe('正在运行命令 · 跑登录页的测试')
    const first = rollOf(view.container)
    expect(presentToolCard([streaming('{"desc":"跑登录页的测试"')]).steps[0].row.summary).toBe('跑登录页的测试')
    view.rerender(runningCard([streaming('{"desc":"跑登录页的测试","command":"npx vitest run src/pages')]))
    settle()
    expect(titleOf(view.container)).toBe('正在运行命令 · 跑登录页的测试')
    const args = { desc: '跑登录页的测试', command: 'npx vitest run src/pages' }
    view.rerender(runningCard([call('c1', 'bash', { status: 'executing', timestamp: T0, arguments: args })]))
    expect(titleOf(view.container)).toBe('正在运行命令 · 跑登录页的测试')
    expect(rollOf(view.container)).toBe(first)
    expect(presentToolCard([call('c1', 'bash', { arguments: args })]).steps[0].row.command).toBe('npx vitest run src/pages')
  })

  it('参数还没写出能念的内容时只说在做什么,不露工具名与半截 JSON', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const streaming = (args: string) =>
      call('c1', 'bash', { status: 'input-streaming', timestamp: T0, arguments: {}, streamingArgs: args })
    const view = render(runningCard([streaming('')]))
    for (const args of ['', '{"comm', '{"command', '{"command":']) {
      view.rerender(runningCard([streaming(args)]))
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(titleOf(view.container)).toBe('正在运行命令')
    }
  })

  it('小人只在跑着的头行上:有工具在跑时低头干活,等和想时左右看,收场后离开', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 10_000)
    const moodOf = (container: HTMLElement) => container.querySelector('[data-buddy]')?.getAttribute('data-buddy')
    const busy = call('c1', 'bash', { status: 'executing', startTime: T0 + 9_000, arguments: { command: 'make' } })
    const done = call('c1', 'bash', { startTime: T0 + 9_000, durationMs: 1_000, arguments: { command: 'make' } })
    const view = render(runningCard([busy]))
    expect(moodOf(view.container)).toBe('work')
    view.rerender(runningCard([done], { thinking: true }))
    expect(moodOf(view.container)).toBe('look')
    view.rerender(runningCard([done], { running: false }))
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(moodOf(view.container)).toBeUndefined()
    const history = render(runningCard([done], { running: false }))
    expect(moodOf(history.container)).toBeUndefined()
  })

  it('状态行第一次出现不滚(发送占位换成真消息时不会滚两遍),换字才滚', () => {
    const view = render(<ToolStatusHead thinking={false} />)
    expect(view.container.querySelector('[data-roll]')).toBeNull()
    view.rerender(<ToolStatusHead thinking />)
    const roll = view.container.querySelector('[data-roll]')!
    expect(roll.querySelector('[aria-hidden="true"]')!.textContent).toBe('等待响应')
    expect(view.container.querySelector('[data-tool-head-title]')!.textContent).toBe('思考中')
  })

  const rollCss = () =>
    readFileSync(resolve(process.cwd(), 'src/content/tools/ToolCard.module.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')

  it('滚动的降级写在样式里:动效档「无」与减少动态效果下不走过渡,滚走的那句也不留', () => {
    const css = rollCss()
    expect(css).toContain('transition: transform var(--dur-card-flip) var(--ease-out)')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    const block = reduced.slice(0, reduced.indexOf('}\n}'))
    expect(block).toContain('.rollStack[data-roll]')
    expect(block).toMatch(/\.rollPrev \{\s*display: none;/)
  })

  it('滚走的旧句与新句叠在同一格:长句滚成短句时旧句按自己的宽度走完,滚完才收', () => {
    const css = rollCss()
    const rule = (name: string) => {
      const start = css.indexOf(`\n${name} {`)
      return css.slice(start, css.indexOf('}', start))
    }
    expect(rule('.rollStack')).toContain('display: grid')
    expect(rule('.rollPrev')).toContain('grid-area: 1 / 1')
    expect(rule('.rollText')).toContain('grid-area: 1 / 1')
    expect(rule('.rollPrev')).not.toContain('position: absolute')
    expect(rule('.rollPrev')).toContain('animation: var(--kf-roll-away) var(--dur-card-flip) forwards')
    const motion = readFileSync(resolve(process.cwd(), 'src/styles/motion.css'), 'utf-8')
    expect(motion).toContain('--kf-roll-away: rollAway;')
    expect(motion).toMatch(/@keyframes rollAway \{\s*to \{\s*display: none;/)
  })
})

describe('V2:状态长在图标上,不长成一个词', () => {
  const single = (patch: Record<string, unknown> = {}) =>
    draw([call('c1', 'read', { arguments: { path: '/repo/a.ts' }, ...patch })])

  it('一步也有 working group 头行;默认收起,点开才见那一行', async () => {
    const { container } = await draw(
      [call('c1', 'read', { arguments: { path: '/repo/a.ts' }, result: { details: { lineCount: 42 } } })],
      { expandSingle: false },
    )
    expect(headOf(container)).not.toBeNull()
    expect(visibleRows(container)).toHaveLength(0)
    await open(headOf(container)!)
    expect(visibleRows(container)).toHaveLength(1)
  })

  it('成功 = ok 态,右端是成果词,没有「已完成」这类打卡词', async () => {
    const { container } = await single({ result: { details: { lineCount: 42 } } })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('ok')
    expect(container.textContent).toContain('42 行')
    expect(rowOf(container, 'c1').textContent).not.toContain('已完成')
  })

  it('失败 = bad 态,右端是后端说的那句原话', async () => {
    const { container } = await single({ status: 'failed', error: 'ENOENT: 没有这个文件' })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('bad')
    expect(container.textContent).toContain('ENOENT: 没有这个文件')
  })

  it('运行中 = busy 态,右端不写耗时也不写「执行中」,**不转圈**', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 1_400)
    const { container } = await single({ status: 'executing', startTime: T0 })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('busy')
    expect(container.textContent).not.toContain('1.4s')
    expect(container.textContent).not.toContain('执行中')
    expect(container.querySelector('[aria-hidden="true"][class*="ring"]')).toBeNull()
  })

  it('认不出的状态既不猜是哪一态,也不吞掉那个枚举', async () => {
    const { container } = await single({ status: 'teleported' })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('unknown')
    expect(container.textContent).toContain('teleported')
  })

  it('成果词与耗时都缺席时右端就是空的 —— 宁可空着,不拿一句话去填', async () => {
    const { container } = await single()
    expect(rowOf(container, 'c1').textContent).toBe('a.ts')
  })

  it('呼吸的降级写在样式里:reduced-motion 下停在常亮,不是关掉反馈', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/content/tools/ToolCard.module.css'), 'utf-8')
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(block).toContain("[data-tool-tone='busy'] > .toolIcon")
    expect(block).toContain('animation: none')
    expect(block).toContain('opacity: 1')
  })
})

describe('C1 抽屉:行下原位下拉', () => {
  it('多行命令没有输出也能展开,完整命令按原样放在抽屉最上面,行本身只占一行', async () => {
    const command = "cat > a.ts <<'EOF'\nexport const a = 1\nEOF"
    const { container } = await draw([call('c1', 'bash', { arguments: { command } })])
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('aria-disabled')).toBeNull()
    await open(row)
    const full = container.querySelector('[data-tool-full-command]')
    expect(full?.textContent).toBe(`$ ${command}`)
    expect(row.contains(full)).toBe(false)
  })

  it('单行短命令展开后不重复写一遍命令', async () => {
    const { container } = await draw([call('c1', 'bash', { result: 'ok' })])
    await open(rowOf(container, 'c1'))
    expect(container.querySelector('[data-tool-full-command]')).toBeNull()
  })

  const single = (patch: Record<string, unknown> = {}) =>
    draw([call('c1', 'read', { arguments: { path: '/repo/a.ts' }, ...patch })])

  it('认得出的工具点开只摆内容:read 是那份文件,不再摆参数表', async () => {
    const { container } = await single({ result: { content: [{ type: 'text', text: 'const a = 1' }] } })
    await open(rowOf(container, 'c1'))
    const drawer = container.querySelector('[data-bare]')
    expect(drawer).toBeTruthy()
    expect(drawer?.querySelector('dl')).toBeNull()
    expect(drawer?.querySelector('[data-block-kind="code"] pre')?.textContent).toContain('const a = 1')
  })

  it('write 点开是写下去的那份文件内容,不是工具那句回执', async () => {
    const { container } = await draw([
      call('c1', 'write', {
        arguments: { path: '/repo/b.ts', content: 'export const b = 2' },
        result: { content: [{ type: 'text', text: 'Successfully wrote 18 bytes to /repo/b.ts' }] },
      }),
    ])
    await open(rowOf(container, 'c1'))
    const drawer = container.querySelector('[data-bare]')!
    expect(drawer.querySelector('dl')).toBeNull()
    const block = drawer.querySelector('[data-block-kind="code"]')
    expect(block?.querySelector('pre')?.textContent).toContain('export const b = 2')
    expect(block?.textContent).toContain('/repo/b.ts')
    expect(drawer.textContent).not.toContain('Successfully wrote')
  })

  it('认不出的工具点开仍是参数 + 结果两节', async () => {
    const { container } = await draw([
      call('c1', 'mystery', { arguments: { query: 'x' }, result: { output: '答案' } }),
    ])
    await open(rowOf(container, 'c1'))
    expect(container.querySelector('[data-bare]')).toBeNull()
    expect(screen.getByText('参数')).toBeTruthy()
    expect(screen.getByText('结果')).toBeTruthy()
    const name = screen.getByText('query')
    expect(name.tagName).toBe('DT')
    expect(name.nextElementSibling?.textContent).toBe('x')
  })

  it('结果那一节**真的走块注册表** —— 长出来的是 code 块,不是抽屉自画的 pre', async () => {
    const { container } = await single({ result: { content: [{ type: 'text', text: 'const a = 1' }] } })
    await open(rowOf(container, 'c1'))
    const block = container.querySelector('[data-block-kind="code"]')
    expect(block).toBeTruthy()
    expect(block?.querySelector('pre')?.textContent).toContain('const a = 1')
    expect(block?.textContent).toContain('typescript')
    expect(block?.textContent).toContain('/repo/a.ts')
  })

  it('再点一下收回去', async () => {
    const { container } = await single({ result: 'x' })
    const row = rowOf(container, 'c1')
    await open(row)
    expect(screen.getByText('结果')).toBeTruthy()
    await open(row)
    expect(row.nextElementSibling?.hasAttribute('data-open')).toBe(false)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, CARD_FLIP_MS + 80))
    })
    expect(screen.queryByText('结果')).toBeNull()
  })

  it('没有结果时留白,不再补一句「没有留下结果」', async () => {
    const { container } = await draw([
      call('c1', 'mystery', { arguments: { query: 'x' } }),
    ])
    await open(rowOf(container, 'c1'))
    expect(screen.getByText('结果')).toBeTruthy()
    expect(screen.queryByText('这次调用没有留下结果')).toBeNull()
  })

  it('失败的那一行点开能看到完整报错,不再是一段空白', async () => {
    const error = '工具执行失败:capability web_search has no available provider in space default'
    const { container } = await draw([
      call('c1', 'web_search', { status: 'failed', arguments: { query: '落地灯' }, error }),
    ])
    await open(rowOf(container, 'c1'))
    expect(container.querySelector('[data-tool-fault]')?.textContent).toBe(error)
  })

  it('bash 失败、没有输出也能展开,抽屉里是那句报错', async () => {
    const { container } = await draw([
      call('c1', 'bash', { status: 'failed', arguments: { command: 'ls' }, error: '工具执行失败:进程起不来' }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('aria-disabled')).toBeNull()
    await open(row)
    expect(container.querySelector('[data-tool-fault]')?.textContent).toBe('工具执行失败:进程起不来')
  })

  it('执行中的行能展开,没有输出就留白', async () => {
    const { container } = await draw([
      call('c1', 'mystery', { arguments: { query: 'x' }, status: 'executing', startTime: T0 }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.tagName).toBe('BUTTON')
    await open(row)
    expect(screen.getByText('结果')).toBeTruthy()
    expect(screen.queryByText('还没有输出')).toBeNull()
    expect(screen.queryByText('这次调用没有留下结果')).toBeNull()
  })

  it('参数生成中的行按不动 —— 那一刻连一份参数都摆不出来', async () => {
    const { container } = await draw([
      call('c1', 'bash', { status: 'input-streaming', arguments: {}, streamingArgs: '{"comm' }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.tagName).toBe('BUTTON')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    expect(row.getAttribute('tabindex')).toBe('-1')
    expect(row.getAttribute('aria-expanded')).toBeNull()
    await open(row)
    expect(container.querySelector('[class*="drawer"]')).toBeNull()
  })
})


describe('多步:头行说的是这几步本身,不是一句计数旁白', () => {
  it('头行 = 摘要句,没有总耗时,收起时清单不在场', async () => {
    const { container } = await draw([
      call('c1', 'read', { durationMs: 120 }),
      call('c2', 'bash', { durationMs: 380 }),
    ])
    const head = headOf(container)!
    expect(head.textContent).not.toContain('执行了')
    expect(head.querySelector('[data-tool-head-title]')?.textContent).toContain('读取了 1 个文件')
    expect(head.querySelector('[data-tool-head-title]')?.textContent).toContain('运行了 1 条命令')
    expect(head.textContent).not.toContain('0.5s')
    expect(visibleRows(container)).toHaveLength(0)
    await open(head)
    expect(visibleRows(container)).toHaveLength(2)
  })

  it('头行按类型汇总,不把单步工具名一个个列出来', async () => {
    const { container } = await draw([
      call('c1', 'read'),
      call('c2', 'edit'),
      call('c3', 'bash'),
      call('c4', 'write'),
      call('c5', 'grep'),
    ])
    const detail = headOf(container)!.querySelector('[data-tool-head-title]')?.textContent ?? ''
    expect(detail).toContain('读取了 1 个文件')
    expect(detail).toContain('修改了 2 个文件')
    expect(detail).toContain('运行了 1 条命令')
    expect(detail).not.toContain('+')
  })

  it('有失败就在头行右端亮一句红', async () => {
    const { container } = await draw([
      call('c1'),
      call('c2', 'read', { status: 'failed', error: '炸了' }),
    ])
    expect(headOf(container)!.textContent).toContain('1 失败')
  })

  it('头行只有一行字,不画图标轨 / 计数行', async () => {
    const { container } = await draw([
      call('c1', 'read'),
      call('c2', 'read'),
      call('c3', 'bash'),
    ])
    expect(container.querySelectorAll('[data-tool-rail-icon]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-tool-count]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-tool-head-detail]')).toHaveLength(0)
    expect(headOf(container)!.querySelector('[data-tool-head-title]')?.textContent).toContain(
      '读取了 2 个文件',
    )
  })
})

describe('展开 = 全部步,按时间序', () => {
  it('点开成清单,每一格一行', async () => {
    const { container } = await draw([call('c1', 'read'), call('c2', 'bash')])
    await open(headOf(container)!)
    expect(visibleRows(container)).toHaveLength(2)
    expect(container.textContent).toContain('c1.ts')
    expect(container.textContent).toContain('cmd')
  })

  it('同名连发在清单里是一行「×N」,点开才逐条', async () => {
    const { container } = await draw([call('c1'), call('c2'), call('c3')])
    await open(headOf(container)!)
    expect(visibleRows(container)).toHaveLength(0)
    const aggregate = container.querySelector('[data-tool-aggregate]') as HTMLElement
    expect(aggregate.hasAttribute('hidden')).toBe(false)
    expect(aggregate.textContent).toContain('×3')

    await open(aggregate)
    expect(visibleRows(container).map((row) => row.getAttribute('data-call-id'))).toEqual([
      'c1',
      'c2',
      'c3',
    ])
  })

  it('聚合行点开后仍是**时间序**,失败那条不上浮', async () => {
    const { container } = await draw([
      call('c1'),
      call('c2'),
      call('c3', 'read', { status: 'failed', error: '炸了' }),
    ])
    await open(headOf(container)!)
    await open(container.querySelector('[data-tool-aggregate]')!)
    expect(visibleRows(container).map((row) => row.getAttribute('data-call-id'))).toEqual([
      'c1',
      'c2',
      'c3',
    ])
  })

  it('清单里的行同样能拉开 C1 抽屉(嵌套复用一路到底)', async () => {
    const { container } = await draw([
      call('c1', 'read', { result: { content: [{ type: 'text', text: 'const a = 1' }] } }),
      call('c2', 'bash'),
    ])
    await open(headOf(container)!)
    await open(rowOf(container, 'c1'))
    expect(screen.getByText('结果')).toBeTruthy()
    expect(container.querySelector('[data-block-kind="code"]')).toBeTruthy()
  })
})


describe('§6.5 第 1 条:行不重挂', () => {
  it('同一 callId 的行在 input-streaming → executing → completed 三挡前后是同一个节点', async () => {
    const streaming = call('c1', 'bash', {
      status: 'input-streaming',
      arguments: {},
      streamingArgs: '{"command": "rg -n',
    })
    const { container, rerender } = render(
      <ToolCard card={presentToolCard([streaming])} ctx={ctx} />,
    )
    await act(async () => undefined)
    const first = rowOf(container, 'c1')

    await act(async () => {
      rerender(
        <ToolCard
          card={presentToolCard([{ ...streaming, streamingArgs: '{"command": "rg -n foo"' } as ProjectedToolCall])}
          ctx={ctx}
        />,
      )
    })
    expect(rowOf(container, 'c1')).toBe(first)

    await act(async () => {
      rerender(
        <ToolCard
          card={presentToolCard([
            call('c1', 'bash', { status: 'executing', startTime: T0 }),
          ])}
          ctx={ctx}
        />,
      )
    })
    const executing = rowOf(container, 'c1')

    await act(async () => {
      rerender(
        <ToolCard
          card={presentToolCard([call('c1', 'bash', { durationMs: 900 })])}
          ctx={ctx}
        />,
      )
    })
    expect(rowOf(container, 'c1')).toBe(executing)
  })

  it('第二步到达时,第一步那一行**不重挂**(卡是同一个元素,行也是)', async () => {
    const first = call('c1', 'read')
    const { container, rerender } = render(<ToolCard card={presentToolCard([first])} ctx={ctx} />)
    await act(async () => undefined)
    const card = container.querySelector('[data-tool-card]')
    const row = rowOf(container, 'c1')

    await act(async () => {
      rerender(<ToolCard card={presentToolCard([first, call('c2', 'bash')])} ctx={ctx} />)
    })
    expect(container.querySelector('[data-tool-card]')).toBe(card)
    expect(rowOf(container, 'c1')).toBe(row)
  })
})

describe('§6.5 第 6 / 7 条:活槽位常驻、快步骤不闪', () => {
  it('默认收起时活槽位也不露;头行只写当前那一步,点开才是全体步', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 5_000)
    const { container } = await draw([
      call('c1', 'read', { durationMs: 30 }),
      call('c2', 'bash', { status: 'executing', startTime: T0 + 4_000 }),
    ])
    expect(visibleRows(container)).toHaveLength(0)
    const head = headOf(container)!
    const title = head.querySelector('[data-tool-head-title]')?.textContent ?? ''
    expect(title).toBe('正在运行命令 · cmd-c2')
    expect(head.textContent).not.toContain('读取了')
    await open(head)
    expect(visibleRows(container).map((row) => row.getAttribute('data-call-id'))).toEqual(['c1', 'c2'])
  })

  it('没有正在跑的:头行只有计数,点开仍是全部步', async () => {
    const { container } = await draw([
      call('c1', 'read', { durationMs: 30 }),
      call('c2', 'bash', { durationMs: 40 }),
    ])
    const head = headOf(container)!
    expect(head.querySelector('[data-tool-head-title]')?.textContent).toBe('读取了 1 个文件 · 运行了 1 条命令')
    expect(head.textContent).toBe('读取了 1 个文件 · 运行了 1 条命令')
    expect(visibleRows(container)).toHaveLength(0)
    await open(head)
    expect(visibleRows(container).map((row) => row.getAttribute('data-call-id'))).toEqual(['c1', 'c2'])
  })

  it('刚开始(< 250ms)的那一步也在步骤轨里,但收起时不露行', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 100)
    const { container } = await draw([
      call('c1', 'read', { durationMs: 30 }),
      call('c2', 'bash', { status: 'executing', startTime: T0 }),
    ])
    expect(visibleRows(container)).toHaveLength(0)
    await open(headOf(container)!)
    expect(visibleRows(container).map((row) => row.getAttribute('data-call-id'))).toEqual(['c1', 'c2'])
  })
})

describe('§6.6 活性读数:分得清「还在收」和「卡住了」', () => {
  const mountThenWait = async (patch: Record<string, unknown>, waitMs: number) => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const view = await draw([call('c1', 'bash', { startTime: T0, ...patch })])
    await act(async () => {
      vi.advanceTimersByTime(waitMs)
    })
    return view
  }

  it('执行中静默 5.1 秒:色调转 warn,但不再把摘要换成「没收到数据」', async () => {
    const { container } = await mountThenWait({ status: 'executing', liveAt: T0 }, 5_100)
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('data-tool-tone')).toBe('warn')
    expect(row.textContent).not.toContain('没收到数据')
    expect(row.textContent).not.toContain('可能卡住了')
    expect(row.textContent).not.toContain('5.1s')
  })

  it('参数流静默说的是另一句(「参数已 N 秒没有新字符」)', async () => {
    const { container } = await mountThenWait(
      {
        status: 'input-streaming',
        arguments: {},
        streamingArgs: '{"command": "rg',
        timestamp: T0,
        liveAt: T0,
      },
      6_000,
    )
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('data-tool-tone')).toBe('warn')
    expect(row.textContent).not.toContain('参数已')
    expect(row.textContent).toContain('rg')
  })

  it('静默过 30 秒也不补「可能卡住了」', async () => {
    const { container } = await mountThenWait({ status: 'executing', liveAt: T0 }, 31_000)
    expect(rowOf(container, 'c1').textContent).not.toContain('可能卡住了')
  })

  it('数据在来就不说静默 —— 判据是静默时长,不是「跑了多久」', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const live = (liveAt: number) =>
      presentToolCard([
        call('c1', 'bash', { status: 'executing', startTime: T0, liveAt }) as ProjectedToolCall,
      ])
    const { container, rerender } = render(<ToolCard card={live(T0)} ctx={ctx} />)
    await act(async () => undefined)
    for (let elapsed = 3_000; elapsed <= 21_000; elapsed += 3_000) {
      await act(async () => {
        vi.advanceTimersByTime(3_000)
        rerender(<ToolCard card={live(T0 + elapsed)} ctx={ctx} />)
      })
    }
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('data-tool-tone')).toBe('busy')
    expect(row.textContent).not.toContain('没收到数据')
  })

  it('冷开一条两年前的会话:静默从**打开会话**算起,不是从对端的钟算起', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 86_400_000 * 700)
    const { container } = await draw([
      call('c1', 'bash', { status: 'executing', startTime: T0, timestamp: T0 }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('data-tool-tone')).toBe('busy')
    expect(row.textContent).not.toContain('没收到数据')

    await act(async () => {
      vi.advanceTimersByTime(6_000)
    })
    expect(rowOf(container, 'c1').textContent).not.toContain('没收到数据')
  })
})

describe('§6.5 第 2 / 9 条:几何锁定的样式契约', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/content/tools/ToolCard.module.css'), 'utf-8')
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const block = (selector: string) => {
    const at = code.indexOf(selector)
    expect(at, `样式表里找不到 ${selector}`).toBeGreaterThan(-1)
    return code.slice(at, code.indexOf('}', at))
  }

  it('藏起来的行真的不占位 —— UA 那条 [hidden] 压不过 .row 的 display:flex', () => {
    expect(block('.row[hidden]')).toContain('display: none')
  })

  it('悬停不改底色和字色,箭头平时藏着,悬停或键盘聚焦才出现', () => {
    expect(code).not.toMatch(/\.row[^{}]*:hover/)
    expect(code.match(/[^{}]*\.workingHead:hover[^{}]*\{/g)?.map((one) => one.trim())).toEqual([
      '.workingHead:hover .caret,\n.workingHead:focus-visible .caret {',
    ])
    expect(block('.caret {')).toContain('opacity: 0')
    expect(block('.workingHead:hover .caret')).toContain('opacity: 1')
  })

  it('摘要单行截断,不换行 —— 一条 delta 不许把行撑高', () => {
    const rule = block('.toolSummary')
    expect(rule).toContain('white-space: nowrap')
    expect(rule).toContain('text-overflow: ellipsis')
  })

  it('行高有地板:换挡时右端从空变成读数,行不许塌', () => {
    expect(block('.row {')).toContain('min-height: var(--tool-row-h)')
  })

  it('工具头是一行:有行高地板,标题单行截断,第二行与图标轨的样式都不在了', () => {
    expect(block('.workingHead {')).toContain('min-height: var(--row-h)')
    const title = block('.workingTitleText {')
    expect(title).toContain('white-space: nowrap')
    expect(title).toContain('text-overflow: ellipsis')
    for (const gone of ['.headTop', '.workingDetail', '.rail {', '.counts {']) {
      expect(code.includes(gone), `${gone} 应该已经删掉`).toBe(false)
    }
  })

  it('零字面值:时长、颜色、间距一律走 token', () => {
    expect(code).not.toMatch(/:\s*#[0-9a-fA-F]{3,8}\b/)
    expect(code).not.toMatch(/\b\d+ms\b/)
  })
})

describe('§6.2 参数生成中:命令逐字长,右端不写字', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 120)
  })

  it('半截 JSON 解析成命令首词 + 后面那截,右端空着、尾巴一枚光标', async () => {
    const { container } = await draw([
      call('c1', 'bash', {
        status: 'input-streaming',
        arguments: {},
        streamingArgs: '{"command": "rg -n \\"follow',
        timestamp: T0,
        liveAt: T0,
      }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.textContent).toContain('rg')
    expect(row.textContent).toContain('-n "follow')
    expect(row.textContent).not.toContain('参数生成中')
    expect(row.querySelector('[class*="cursor"]')).toBeTruthy()
  })

  it('认不出的工具退回原始 JSON 尾巴 —— 半截的就是半截的,那是事实', async () => {
    const { container } = await draw([
      call('c1', 'mystery', {
        toolName: 'mystery',
        toolId: 'mystery',
        status: 'input-streaming',
        arguments: {},
        streamingArgs: '{"weird": 1, "half',
        timestamp: T0,
        liveAt: T0,
      }),
    ])
    expect(rowOf(container, 'c1').textContent).toContain('{"weird"')
  })
})


describe('命令那一步是一行命令,点开只看它的输出', () => {
  const bash = (command: string, patch: Record<string, unknown> = {}) =>
    call('c1', 'bash', { arguments: { command }, ...patch })

  it('行上是 $ 加整条命令', async () => {
    const { container } = await draw([bash('npm test -- Login', { result: { output: 'ok' } })])
    const row = rowOf(container, 'c1')
    expect(row.querySelector('[data-tool-command]')?.textContent).toBe('npm test -- Login')
    expect(row.textContent?.startsWith('$npm test -- Login')).toBe(true)
  })

  it('跑着的命令在命令字上扫光,收场就停', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 120)
    const running = bash('make build', { status: 'executing', timestamp: T0, startTime: T0, liveAt: T0 + 50 })
    const view = await draw([running])
    const command = () => rowOf(view.container, 'c1').querySelector('[data-tool-command]') as HTMLElement
    expect(command().hasAttribute('data-shimmer')).toBe(true)
    view.rerender(
      <ToolCard
        card={presentToolCard([{ ...running, status: 'completed', result: { output: 'done' } } as unknown as ProjectedToolCall])}
        ctx={ctx}
      />,
    )
    expect(command().hasAttribute('data-shimmer')).toBe(false)
  })

  it('点开只露输出:不重复命令,没有成功 / 退出那一行', async () => {
    const { container } = await draw([
      bash('npm test', { result: { output: 'Tests: 6 passed', metadata: { exitCode: 0 } } }),
    ])
    await open(rowOf(container, 'c1'))
    const drawer = container.querySelector('[data-output]') as HTMLElement
    expect(drawer.textContent).toBe('Tests: 6 passed')
    expect(container.querySelector('[data-block-kind="terminal"]')).toBeNull()
    expect(screen.queryByText('结果')).toBeNull()
  })

  it('失败写在行上:红叉加退出码', async () => {
    const { container } = await draw([
      bash('npm run lint', { status: 'failed', result: { output: 'error', metadata: { exitCode: 1 } } }),
    ])
    const mark = rowOf(container, 'c1').querySelector('[data-tool-fail]')
    expect(mark?.textContent).toBe('退出码 1')
    expect(mark?.querySelector('svg')).toBeTruthy()
  })

  it('没有输出的命令按不动', async () => {
    const { container } = await draw([bash('touch a', { result: { output: '' } })])
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    await open(row)
    expect(container.querySelector('[data-output]')).toBeNull()
  })
})


describe('C2-b 工具进度活流:执行中那一行在动', () => {
  const executing = (progress: Record<string, unknown> | undefined, patch: Record<string, unknown> = {}) =>
    call('c1', 'bash', {
      status: 'executing',
      arguments: { command: 'seq 1 20' },
      timestamp: T0,
      startTime: T0,
      liveAt: T0 + 50,
      ...(progress ? { progress } : {}),
      ...patch,
    })
  const reading = (progress: Record<string, unknown> | undefined, patch: Record<string, unknown> = {}) =>
    call('c1', 'read', {
      status: 'executing',
      arguments: { path: 'big.log' },
      timestamp: T0,
      startTime: T0,
      liveAt: T0 + 50,
      ...(progress ? { progress } : {}),
      ...patch,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 120)
  })

  it('摘要 = outputTail 的**最后一行**', async () => {
    const { container } = await draw([reading({ message: 'scan', outputTail: '18\n19\n20' })])
    const row = rowOf(container, 'c1')
    expect(row.textContent).toContain('20')
    expect(row.textContent).not.toContain('18')
  })

  it('没有输出就退到工具自述那一句', async () => {
    const { container } = await draw([reading({ message: 'scanning lines' })])
    expect(rowOf(container, 'c1').textContent).toContain('scanning lines')
  })

  it('一条进度都没有 = 今天的形(presenter 的参数摘要)—— 加性字段,不改旧行为', async () => {
    const { container } = await draw([reading(undefined)])
    expect(rowOf(container, 'c1').textContent).toContain('big.log')
  })

  it('命令那一行不摆输出尾行,尾行在点开之后', async () => {
    const { container } = await draw([executing({ outputTail: 'step-3-of-9' })])
    const row = rowOf(container, 'c1')
    expect(row.textContent).not.toContain('step-3-of-9')
    await open(row)
    expect(container.querySelector('[data-tool-live-output]')?.textContent).toBe('step-3-of-9')
  })

  it('跑着的命令没输出时按不动,有了输出同一个节点按得动', async () => {
    const view = await draw([executing(undefined)])
    const before = rowOf(view.container, 'c1')
    expect(before.getAttribute('aria-disabled')).toBe('true')
    view.rerender(<ToolCard card={presentToolCard([executing({ outputTail: 'first line' })])} ctx={ctx} />)
    const after = rowOf(view.container, 'c1')
    expect(after).toBe(before)
    expect(after.hasAttribute('aria-disabled')).toBe(false)
  })

  it('**不画完成进度条** —— 即使工具报了 ratio,收起头行也不把它画成完成度', async () => {
    const { container } = await draw([reading({ outputTail: '10', ratio: 0.5 })])
    expect(container.querySelector('[data-tool-progress]')).toBeNull()
    expect(rowOf(container, 'c1').textContent).toContain('10')
  })

  it('**没报 ratio 就没有那条条** —— 一条恒为 0 的条是造事实', async () => {
    const { container } = await draw([executing({ outputTail: '10' })])
    expect(container.querySelector('[data-tool-progress]')).toBeNull()
  })

  it('进度更新**不重挂那一行**,也不改卡高(§6.5 第 1 / 2 条)', async () => {
    const view = await draw([reading({ outputTail: '1\n2' })])
    const before = rowOf(view.container, 'c1')
    const beforeHeight = (view.container.firstElementChild as HTMLElement).getAttribute('style')
    view.rerender(
      <ToolCard card={presentToolCard([reading({ outputTail: '19\n20' })])} ctx={ctx} />,
    )
    const after = rowOf(view.container, 'c1')
    expect(after).toBe(before)
    expect(after.textContent).toContain('20')
    expect((view.container.firstElementChild as HTMLElement).getAttribute('style')).toBe(beforeHeight)
  })

  it('抽屉里摆 outputTail 的**全部行**(行上只摆最后一行)', async () => {
    const { container } = await draw([executing({ outputTail: '18\n19\n20' })])
    await open(rowOf(container, 'c1'))
    const live = container.querySelector('[data-tool-live-output]') as HTMLElement
    expect(live).toBeTruthy()
    expect(live.textContent).toBe('18\n19\n20')
  })

  it('收场之后进度整节消失(结果那一节接手)', async () => {
    const { container } = await draw([
      call('c1', 'bash', {
        status: 'completed',
        arguments: { command: 'echo hi' },
        progress: { outputTail: 'ZZZ-tail-line' },
        result: { output: 'hi' },
      }),
    ])
    await open(rowOf(container, 'c1'))
    expect(container.querySelector('[data-tool-live-output]')).toBeNull()
    expect(rowOf(container, 'c1').textContent).not.toContain('ZZZ-tail-line')
  })

  it('静默时不再改写进度摘要,也不再补「卡住」文案', async () => {
    vi.setSystemTime(T0)
    const view = await draw([reading({ outputTail: 'ZZZ-tail-line' }, { liveAt: T0 })])
    await act(async () => {
      vi.advanceTimersByTime(6_000)
    })
    const row = rowOf(view.container, 'c1')
    expect(row.getAttribute('data-tool-tone')).toBe('warn')
    expect(row.textContent).not.toContain('没收到数据')
    expect(row.textContent).toContain('ZZZ-tail-line')
  })
})


describe('§6.5 第 8 条 FLIP:挂载那一批一个几何属性都不许读', () => {
  let reads = 0
  let cardHeight = 100
  let frames: FrameRequestCallback[] = []
  let observers: FakeResizeObserver[] = []
  let undo: Array<() => void> = []

  class FakeResizeObserver {
    readonly targets = new Set<Element>()
    constructor(readonly callback: ResizeObserverCallback) {
      observers.push(this)
    }
    observe(el: Element): void {
      this.targets.add(el)
    }
    unobserve(el: Element): void {
      this.targets.delete(el)
    }
    disconnect(): void {
      this.targets.clear()
    }
  }

  function reportHeight(el: Element, height: number): void {
    for (const observer of observers) {
      if (!observer.targets.has(el)) continue
      observer.callback(
        [
          {
            target: el,
            borderBoxSize: [{ blockSize: height, inlineSize: 0 }],
            contentRect: { height } as DOMRectReadOnly,
          } as unknown as ResizeObserverEntry,
        ],
        observer as unknown as ResizeObserver,
      )
    }
  }

  beforeEach(() => {
    reads = 0
    cardHeight = 100
    frames = []
    observers = []
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.hasAttribute('data-tool-card')) return 0
        reads += 1
        return cardHeight
      },
    })
    undo.push(() => {
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
    })
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function readRect(this: HTMLElement) {
        if (this.hasAttribute('data-tool-card')) reads += 1
        return { height: cardHeight, width: 0, top: 0, left: 0 } as DOMRect
      })
    undo.push(() => rect.mockRestore())
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })
    undo.push(() => raf.mockRestore())

    const previousRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver
    undo.push(() => {
      globalThis.ResizeObserver = previousRO
      cardHeights.reset()
    })
  })

  afterEach(() => {
    for (const back of undo) back()
    undo = []
    document.documentElement.removeAttribute('data-motion-tier')
  })

  async function runFrames() {
    const pending = frames
    frames = []
    await act(async () => {
      for (const cb of pending) cb(0)
    })
  }

  const single = () => draw([call('c1', 'read', { result: 'x' })])
  const cardOf = (container: HTMLElement) =>
    container.querySelector('[data-tool-card]') as HTMLElement

  function watchStyle(el: HTMLElement): () => string[] {
    const seen: string[] = []
    const take = (records: MutationRecord[]) => {
      for (const record of records) seen.push(record.oldValue ?? '')
    }
    const mo = new MutationObserver(take)
    mo.observe(el, { attributes: true, attributeFilter: ['style'], attributeOldValue: true })
    return () => {
      take(mo.takeRecords())
      mo.disconnect()
      return [...seen, el.getAttribute('style') ?? '']
    }
  }

  async function drawMany(n: number) {
    const view = render(
      <>
        {Array.from({ length: n }, (_, i) => (
          <ToolCard key={i} card={presentToolCard([call(`m${i}`, 'read', { result: 'x' })])} ctx={ctx} />
        ))}
      </>,
    )
    await act(async () => undefined)
    return view
  }

  it('一次提交挂 200 张卡:offsetHeight / getBoundingClientRect 一次都不读', async () => {
    const { container } = await drawMany(200)
    expect(container.querySelectorAll('[data-tool-card]')).toHaveLength(200)
    expect(reads).toBe(0)
    expect(frames.length).toBe(0)
    await runFrames()
    expect(reads).toBe(0)
  })

  it('挂载那一次只上账不读数:RO 收到这张卡,几何读仍然是 0;卸载即销账', async () => {
    const { container, unmount } = await single()
    const card = cardOf(container)
    expect(observers.some((o) => o.targets.has(card))).toBe(true)
    expect(cardHeights.size).toBe(1)
    expect(reads).toBe(0)

    unmount()
    expect(cardHeights.size).toBe(0)
    expect(observers.some((o) => o.targets.has(card))).toBe(false)
  })

  it('RO 报过之后再变结构:FLIP 的起点就是 RO 报的那个高', async () => {
    const { container } = await single()
    const card = cardOf(container)
    reportHeight(card, 100)
    expect(reads).toBe(0)

    const seen = watchStyle(card)
    cardHeight = 140
    await open(rowOf(container, 'c1'))
    const styles = seen()

    expect(reads).toBeGreaterThan(0)
    expect(card.style.height).toBe('140px')
    expect(styles.some((style) => style.includes('height: 100px'))).toBe(true)
  })

  it('RO 报的是 0(卡在跳渲的子树里):账不被冲掉,起点还是上一次那个真值', async () => {
    const { container } = await single()
    const card = cardOf(container)
    reportHeight(card, 100)
    reportHeight(card, 0)

    const seen = watchStyle(card)
    cardHeight = 140
    await open(rowOf(container, 'c1'))

    expect(seen().some((style) => style.includes('height: 100px'))).toBe(true)
  })

  it('RO 一次都没报过就变结构:不做过渡,内联 height 一个字都不写', async () => {
    const { container } = await single()
    cardHeight = 140
    await open(rowOf(container, 'c1'))
    expect(cardOf(container).style.height).toBe('')
  })

  it('没有 ResizeObserver 的宿主(jsdom 缺省)同样直切,而不是退回同步读', async () => {
    const previous = globalThis.ResizeObserver
    Reflect.deleteProperty(globalThis, 'ResizeObserver')
    cardHeights.reset()
    try {
      const { container } = await single()
      expect(reads).toBe(0)
      cardHeight = 140
      await open(rowOf(container, 'c1'))
      expect(cardOf(container).style.height).toBe('')
    } finally {
      globalThis.ResizeObserver = previous
      cardHeights.reset()
    }
  })

  it('动效档 none:整段不做,所以连账都不问(判据排在读之前)', async () => {
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const { container } = await single()
    const card = cardOf(container)
    reportHeight(card, 100)
    expect(reads).toBe(0)
    expect(frames.length).toBe(0)
    await open(rowOf(container, 'c1'))
    expect(reads).toBe(0)
    expect(card.style.height).toBe('')
  })
})


describe('大结果:卡上说它有多大,展开那一刻才取正文', () => {
  const deferred = (bytes: number, preview?: string) => ({
    '@toolResult': { toolCallId: 'c1', slot: 'result', bytes, hash: 'ab12', ...(preview ? { preview } : {}) },
  })

  it('行上右端说的是「结果 N,展开时取」,不是一段空白', async () => {
    const { container } = await draw([call('c1', 'bash', { result: deferred(40 * 1024) })])
    expect(container.textContent).toContain('40 KB')
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('ok')
  })

  it('展开:摆后端摘的那段开头 + 说一句此刻的状态;没有会话就不去取', async () => {
    const { container } = await draw([call('c1', 'bash', { result: deferred(40 * 1024, '开头那一段') })])
    await open(rowOf(container, 'c1'))
    expect(container.textContent).toContain('开头那一段')
    expect(container.textContent).toContain('40 KB')
    expect(container.querySelector('[data-block-kind="code"]')).toBeNull()
  })

  it('正文到手之后就是一张普通的卡 —— 引用那一格不再出现', async () => {
    const { container } = await draw([call('c1', 'bash', { result: '整段真的输出' })])
    await open(rowOf(container, 'c1'))
    expect(container.textContent).toContain('整段真的输出')
    expect(container.textContent).not.toContain('KB')
  })
})

describe('开合时钉住的是被点的那一行', () => {
  it('卡头报整张卡,里面的一步报那一行自己', async () => {
    const heard: UserToggle[] = []
    const { container } = render(
      <GeometryReportContext.Provider value={{ toggle: (change) => { heard.push(change); return change.open }, jump: () => undefined }}>
        <ToolCard card={presentToolCard([call('a', 'bash', { result: 'out-a' }), call('b', 'bash', { result: 'out-b' })])} ctx={ctx} />
      </GeometryReportContext.Provider>,
    )
    await open(headOf(container)!)
    expect(heard.at(-1)?.el).toBe(container.querySelector('[data-tool-card]'))
    for (const aggregate of container.querySelectorAll('[data-tool-aggregate]:not([hidden])')) {
      await open(aggregate)
      expect(heard.at(-1)?.el).toBe(aggregate)
    }
    const row = rowOf(container, 'b')
    await open(row)
    await open(row)
    expect(heard.slice(-2).map(({ el, open }) => ({ el, open }))).toEqual([{ el: row, open: true }, { el: row, open: false }])
    expect(heard.at(-1)?.height).toBeTypeOf('number')
  })
})
