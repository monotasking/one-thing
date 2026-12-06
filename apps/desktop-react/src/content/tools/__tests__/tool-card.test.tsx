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
import { cardHeights } from '../card-heights'

/**
 * 工具卡的上屏测(C2-a)。**两份旧测并成一份** —— `tool-row.test.tsx`(A1 卡行 +
 * V2 三态 + C1 抽屉)与 `tool-group.test.tsx`(计数句 ↔ 执行清单),因为 §6.1 之后
 * 它们画的本来就是同一张卡:分成两份测等于承认还有两种画法。
 *
 * 这一层测得到、纯函数层测不到的四件事:
 *  ① **三态标记真的落到 DOM 上**(颜色是 CSS 的事,「这一行是哪一态」是组件的判断);
 *  ② **能不能展开**这条闸(参数生成中的行不许拉开 —— 那一刻连参数都摆不出来);
 *  ③ **抽屉里的结果真的走块注册表** —— 「一张注册表,两个产地」那条铁律的唯一
 *     可机检点:断言抽屉里长出来的是 `data-block-kind="code"` 的那个组件;
 *  ④ **§6.5 的稳定性纪律**:同一 callId 的行在三次换挡前后是**同一个 DOM 节点**、
 *     收起态活槽位不空、快步骤不露 busy 形、静默读数按秒走。
 */

// shiki 是异步的,而这里断言的是素文本先行 —— 与 kinds 冒烟同一条。
vi.mock('../../code/highlight', () => ({
  loadHighlighter: () => Promise.resolve(undefined),
  highlight: () => undefined,
  HIGHLIGHT_THEME: 'vitesse-light',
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
  // 代码块的懒加载闸是异步的;等它落定再断言,免得 act 警告淹掉真信号。
  await act(async () => undefined)
  /*
   * 单发也默认收起之后,大量旧用例要的是「那一行」本身。这里给单发一个
   * 默认展开,把旧用例的视线放回行上;多步用例仍旧从收起态开始(它们自己点)。
   * 需要测单发收起态的用例显式传 `{ expandSingle: false }`。
   */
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

/** 一行 = 带 `data-call-id` 的那个元素(button 或 div,取决于能不能展开)。 */
const rowOf = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-call-id="${id}"]`) as HTMLElement

/** 看得见的行(藏起来的行**仍然在树上** —— 那正是零重挂靠的东西)。 */
const visibleRows = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-call-id]')).filter(
    (row) => !row.hasAttribute('hidden'),
  )

const headOf = (container: HTMLElement) =>
  container.querySelector('[data-tool-head]') as HTMLElement | null

/* ═══ 一步的卡:与从前那张单发卡逐条相同 ═══════════════════════════════ */

describe('工具头只有一行:进行中只报状态,收场后才写做了几条与耗时', () => {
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

  it('收场之后才在末尾写这组的耗时,不带「用时」两个字', () => {
    const { container } = drawCard(
      [call('c1', 'read', { durationMs: 500, arguments: { path: 'a.ts' } })],
      { running: false },
    )
    expect(titleOf(container)).toBe('读取了 1 个文件')
    expect(headOf(container)!.textContent).toContain('0.5s')
    expect(headOf(container)!.textContent).not.toContain('用时')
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
    const view = render(runningCard([streaming('{"command":"npx vitest run src/pages')]))
    expect(titleOf(view.container)).toBe('正在运行命令 · npx vitest run src/pages')
    const first = rollOf(view.container)
    view.rerender(runningCard([streaming('{"command":"npx vitest run src/pages/Login.test.tsx --coverage')]))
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
    // 头行在算不出耗时时会说「已完成」;这一行自己不许用打卡词填右端。
    expect(rowOf(container, 'c1').textContent).not.toContain('已完成')
  })

  it('失败 = bad 态,右端是后端说的那句原话', async () => {
    const { container } = await single({ status: 'failed', error: 'ENOENT: 没有这个文件' })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('bad')
    expect(container.textContent).toContain('ENOENT: 没有这个文件')
  })

  /**
   * 09-02 批 6:**右端那枚 spinner 退役**(Spinner 只许出现在按钮内或状态栏,
   * 而这是长在聊天正文流里的一行)。断言反过来钉住它不许回来。
   *
   * C2-a 又改了右端说什么:那句不变的「执行中」退役,换成**活的耗时**(§6.2)——
   * 一个在数据停了之后一个字都不变的词,正是用户报的「不知道它是不是卡住了」。
   */
  it('运行中 = busy 态,右端是**活的耗时**而不是「执行中」,**不转圈**', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 1_400)
    const { container } = await single({ status: 'executing', startTime: T0 })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('busy')
    expect(container.textContent).toContain('1.4s')
    expect(container.textContent).not.toContain('执行中')
    // ui/Spinner 的环那一格带 class *ring*(装饰性、无 label)—— 一颗都不许有。
    expect(container.querySelector('[aria-hidden="true"][class*="ring"]')).toBeNull()
  })

  it('认不出的状态既不猜是哪一态,也不吞掉那个枚举', async () => {
    const { container } = await single({ status: 'teleported' })
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('unknown')
    expect(container.textContent).toContain('teleported')
  })

  it('成果词与耗时都缺席时右端就是空的 —— 宁可空着,不拿一句话去填', async () => {
    const { container } = await single()
    // 头行有它自己的字(当前工具 / Worked for);「右端空着」说的是那一行。
    expect(rowOf(container, 'c1').textContent).toBe('a.ts')
  })

  it('呼吸的降级写在样式里:reduced-motion 下停在常亮,不是关掉反馈', () => {
    // jsdom 不排版、不求值媒体查询,所以这一条只能对**样式源**断言 —— 它仍然是
    // 机器判据(改坏了当场红),比走查清单硬。
    const css = readFileSync(resolve(process.cwd(), 'src/content/tools/ToolCard.module.css'), 'utf-8')
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(block).toContain("[data-tool-tone='busy'] > .toolIcon")
    expect(block).toContain('animation: none')
    expect(block).toContain('opacity: 1')
  })
})

describe('C1 抽屉:行下原位下拉', () => {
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
    // 檐上那两格是块壳画的(语言 + 文件名位)—— 证明它走的是同一条壳,不是复制的。
    expect(block?.textContent).toContain('typescript')
    expect(block?.textContent).toContain('/repo/a.ts')
  })

  it('再点一下收回去', async () => {
    const { container } = await single({ result: 'x' })
    const row = rowOf(container, 'c1')
    await open(row)
    expect(screen.getByText('结果')).toBeTruthy()
    await open(row)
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

  /**
   * 拍点 ⑩:**执行中的行也能展开**(§6.2)。空态那句话跟着换 ——
   * 对一条正在跑的调用说「没有留下结果」是说错,不是说少。
   */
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

  /*
   * 参数生成中的行**按不动**,但它仍然是同一个 `<button>`(R 线 F1,2026-09-22)。
   *
   * 这条用例从前断言 `tagName === 'DIV'` —— 那是拿标签当「能不能展开」的取件口,
   * 而代价是参数收齐那一拍整行换元素、换元素就是重挂(八格真机场景每行都量到
   * `重挂 1 · 换元素 1 ["DIV","BUTTON"]`),新生的按钮又从头播一次进场动画。
   * 今天「能不能展开」由 `aria-disabled` 说,而纪律第 1 条「从第一个参数 delta 到
   * 收场是同一个 DOM 节点」因此没有例外。
   */
  it('参数生成中的行按不动 —— 那一刻连一份参数都摆不出来', async () => {
    const { container } = await draw([
      call('c1', 'bash', { status: 'input-streaming', arguments: {}, streamingArgs: '{"comm' }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.tagName).toBe('BUTTON')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    // 不进 Tab 序:一个按得动却什么也不发生的钮会把焦点停在半路上。
    expect(row.getAttribute('tabindex')).toBe('-1')
    // 也不自称展开态 —— 它压根没有可展开的东西。
    expect(row.getAttribute('aria-expanded')).toBeNull()
    await open(row)
    expect(container.querySelector('[class*="drawer"]')).toBeNull()
  })
})

/* ═══ 多步的卡:头行 + 活槽位 + 展开清单 ═══════════════════════════════ */

describe('多步:头行说的是这几步本身,不是一句计数旁白', () => {
  it('头行 = 摘要句 + 右端总耗时,收起时清单不在场', async () => {
    const { container } = await draw([
      call('c1', 'read', { durationMs: 120 }),
      call('c2', 'bash', { durationMs: 380 }),
    ])
    const head = headOf(container)!
    // 计数句「执行了 N 步」退役:头行画的是这几步的名。
    expect(head.textContent).not.toContain('执行了')
    expect(head.querySelector('[data-tool-head-title]')?.textContent).toContain('读取了 1 个文件')
    expect(head.querySelector('[data-tool-head-title]')?.textContent).toContain('运行了 1 条命令')
    // 总耗时 = 各次之和,走 §5.7 的唯一产地(只到 0.1s,永不写毫秒)。
    expect(head.textContent).toContain('0.5s')
    // 默认收起:头行之外一行都不露(审批槽在行外,另算)。
    expect(visibleRows(container)).toHaveLength(0)
    // 点开之后才是全部步。
    await open(head)
    expect(visibleRows(container)).toHaveLength(2)
  })

  it('过了一分钟换成分秒说 —— 「1m 05s」比「65.0s」读得快', async () => {
    const { container } = await draw([
      call('c1', 'read', { durationMs: 65_000 }),
      call('c2', 'bash', { durationMs: 0 }),
    ])
    expect(headOf(container)!.textContent).toContain('1m 05s')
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

  /**
   * 拍点 ⑨:**失败不置顶**。从前展开一个聚合格会把出事的那条提到第一行;
   * 09-05 撤掉 —— 顺序是这张卡唯一的结构,重排等于把「先做了什么」抹掉。
   */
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

/* ═══ §6.5 稳定性纪律 ═══════════════════════════════════════════════════ */

describe('§6.5 第 1 条:行不重挂', () => {
  /**
   * **这一条是本批的硬要求**:一次调用一行,从第一个参数 delta 到收场是同一个
   * DOM 节点。三次换挡(参数收齐 / 开始执行 / 收场)前后拿到的必须是同一个对象。
   *
   * 反证:把 `key` 从 callId 换成下标、或把藏起来的行改成不渲染,这条当场红。
   */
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

    // 又来一片参数:只改文本,连元素都不换。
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

  it('没有正在跑的:头行是计数加总耗时,不写「用时」,点开仍是全部步', async () => {
    const { container } = await draw([
      call('c1', 'read', { durationMs: 30 }),
      call('c2', 'bash', { durationMs: 40 }),
    ])
    const head = headOf(container)!
    expect(head.querySelector('[data-tool-head-title]')?.textContent).toBe('读取了 1 个文件 · 运行了 1 条命令')
    expect(head.textContent).not.toContain('用时')
    expect(head.textContent).toContain('0.1s')
    expect(visibleRows(container)).toHaveLength(0)
    await open(head)
    expect(visibleRows(container).map((row) => row.getAttribute('data-call-id'))).toEqual(['c1', 'c2'])
  })

  /**
   * 第 7 条:开始后 `MIN_BUSY_MS`(250ms)内还没收场的步才露 busy 形。
   * 门里的那一步不露面,活槽位仍然留给上一步的收场形 —— 那 250ms 里卡上
   * 一行都没有,正是二版量出来的 40↔78 抖动。
   */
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
  /*
   * **静默是从「这台开始等它」算起的**(`silentMsOf`),所以夹具必须走一条真实的
   * 时间线:先上屏(此刻 = 步刚开始),再推时钟。直接把系统钟拨到未来再渲染,
   * 量到的是「刚开始看」,零静默 —— 那正是冷开会话那一形该有的答案。
   */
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
    // 耗时照走 —— 数据停了不代表时间停了。
    expect(row.textContent).toContain('5.1s')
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
    // 二十秒里每三秒来一片数据 —— 跑了很久,却一刻都没有静默过。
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

  it('耗时仍然每秒走一格', async () => {
    const { container } = await mountThenWait({ status: 'executing', liveAt: T0 }, 5_100)
    expect(rowOf(container, 'c1').textContent).toContain('5.1s')
    await act(async () => {
      vi.advanceTimersByTime(1_000)
    })
    expect(rowOf(container, 'c1').textContent).toContain('6.1s')
  })

  /**
   * **冷开会话那一形**(这条是 `silentMsOf` 那个下限存在的理由):账本里躺着一次
   * 两年前开了头、永远没有结局的调用。直接减对端的钟会读出「已 8 千万秒」——
   * 那句话技术上没说错,可它把一个跨时钟的差当成了「等了多久」。
   */
  it('冷开一条两年前的会话:静默从**打开会话**算起,不是从对端的钟算起', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 86_400_000 * 700)
    const { container } = await draw([
      call('c1', 'bash', { status: 'executing', startTime: T0, timestamp: T0 }),
    ])
    const row = rowOf(container, 'c1')
    expect(row.getAttribute('data-tool-tone')).toBe('busy')
    expect(row.textContent).not.toContain('没收到数据')

    // 看了六秒也仍然不显示静默文案。
    await act(async () => {
      vi.advanceTimersByTime(6_000)
    })
    expect(rowOf(container, 'c1').textContent).not.toContain('没收到数据')
  })
})

/**
 * §6.5 第 2 / 9 条(几何锁定 / 读数定宽)只有在**排版**里才看得见,而 jsdom 不排版。
 * 所以这几条对**样式源**断言 —— 仍然是机器判据(改坏了当场红),比走查清单硬,
 * 与「呼吸的降级写在样式里」那一条同一条路。
 */
describe('§6.5 第 2 / 9 条:几何锁定的样式契约', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/content/tools/ToolCard.module.css'), 'utf-8')
  /** 病历文本里也写着这些词,先剥注释再查(读样式表源的门的既有纪律)。 */
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const block = (selector: string) => {
    const at = code.indexOf(selector)
    expect(at, `样式表里找不到 ${selector}`).toBeGreaterThan(-1)
    return code.slice(at, code.indexOf('}', at))
  }

  it('藏起来的行真的不占位 —— UA 那条 [hidden] 压不过 .row 的 display:flex', () => {
    expect(block('.row[hidden]')).toContain('display: none')
  })

  it('耗时定宽右对齐 + tabular-nums:活耗时走一格不推邻格', () => {
    const rule = block('.toolDuration')
    expect(rule).toContain('font-variant-numeric: tabular-nums')
    expect(rule).toContain('min-width: var(--tool-dur-w)')
    expect(rule).toContain('text-align: end')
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
    // 组件文件零字面色值 / px / ms(验收第一轴)。`0.45em` / `2px` 是光标那一格的
    // 形,不是量表上的量 —— 它跟着字号走,所以按 em 与 1–2px 的发丝厚度写。
    expect(code).not.toMatch(/:\s*#[0-9a-fA-F]{3,8}\b/)
    expect(code).not.toMatch(/\b\d+ms\b/)
  })
})

describe('§6.2 参数生成中:命令逐字长,右端不写字', () => {
  beforeEach(() => {
    // 参数刚到,离静默阈值还远 —— 不钉时钟的话真实时间与夹具的 T0 差着几十年,
    // 这一行会被活性读数当成「静默了三十年」。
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
    // 「参数生成中」那句话退役 —— 光标已经说了。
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

/* ═══ C2-b:执行中的过程读数上屏 ═══════════════════════════════════════ */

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
    // 与上面那一组同一条:不钉时钟,活性读数会把这一行判成「静默了三十年」,
    // 而静默那一级压过进度(有进度就不会静默 —— 这一条本身也值得钉,见末条)。
    vi.useFakeTimers()
    vi.setSystemTime(T0 + 120)
  })

  it('摘要 = outputTail 的**最后一行**', async () => {
    const { container } = await draw([reading({ message: 'scan', outputTail: '18\n19\n20' })])
    const row = rowOf(container, 'c1')
    expect(row.textContent).toContain('20')
    // 只摆最后一行,前面几行不上这一行(它们在抽屉里)。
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
    // 工具自报的进度仍然能进那一行的摘要(输出尾行),只是不变成卡的完成度。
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
    // 命令里**不含**尾行那几个字,好让「行上不再有进度」这一条量得干净。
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
    /*
     * 静默是从「这台开始等它」算起的,所以要走一条真实时间线:先上屏,再推钟
     * (直接把系统钟拨到未来再渲染,量到的是「刚开始看」= 零静默)。
     */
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

/* ═══ §6.5 第 8 条 FLIP:量高的次序 ═══════════════════════════════════════ */

/**
 * **量高这件事的次序**(病历在 `ToolCard.tsx` 文件头:切会话 908ms,其中 715ms
 * 全是这一只 layout effect 的强制排版)。
 *
 * 这里数的是**卡自己那一格 `offsetHeight` 被读了几次、什么时候读的** ——
 * jsdom 不排版,所以「快不快」它证不了;但「读没读、在哪一拍读」它证得了,
 * 而病根恰恰是次序:读排在判据前面 + 首帧同步读 = 916 次全量排版。
 */
describe('§6.5 第 8 条 FLIP:挂载那一批一个几何属性都不许读', () => {
  /**
   * 这一组钉的是**第三轮 profile 定下的那条纪律**(病历在 `ToolCard.tsx` 头上):
   * 首帧基线不许逐卡读几何 —— 连排进 `requestAnimationFrame` 都不行,因为 rAF
   * 回调与排版在同一帧里,916 张卡各读一次仍然是那一帧 74% 的钱,而且把
   * `content-visibility: auto` 跳掉的行当场逼回来排版。
   *
   * 「改前」那一格改由共享 `ResizeObserver` 报(`card-heights.ts`),所以这里的
   * 假 RO 是**被测对象的一部分**,不是脚手架:它模拟的正是「浏览器排完版之后
   * 把尺寸交过来」这件事。
   */
  let reads = 0
  let cardHeight = 100
  let frames: FrameRequestCallback[] = []
  let observers: FakeResizeObserver[] = []
  let undo: Array<() => void> = []

  /** 只记下谁在盯着谁 —— 尺寸什么时候「报」由用例自己说(`reportHeight`)。 */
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

  /**
   * 让浏览器「报」一次这只盒子的高。**只报给盯着它的那一只观察者** ——
   * 全壳还有另一只 RO(限高折叠的量尺),把这一发广播给它会把无关的
   * React 更新拖进用例。
   */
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
        // 只数**卡自己**那一格:别的元素读高与这条纪律无关。
        if (!this.hasAttribute('data-tool-card')) return 0
        reads += 1
        return cardHeight
      },
    })
    undo.push(() => {
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
    })
    // `getBoundingClientRect` 是同一件事的另一条口 —— 换一条读法绕过纪律也算违例。
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function readRect(this: HTMLElement) {
        if (this.hasAttribute('data-tool-card')) reads += 1
        return { height: cardHeight, width: 0, top: 0, left: 0 } as DOMRect
      })
    undo.push(() => rect.mockRestore())
    // rAF 换成「记下来」:这一组要证的正是**连一帧都不该排**。
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })
    undo.push(() => raf.mockRestore())

    const previousRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver
    undo.push(() => {
      globalThis.ResizeObserver = previousRO
      // 账本自己那口拆卸 —— 它缓存着上面那只假 RO,不退役会漏进下一个文件。
      cardHeights.reset()
    })
  })

  afterEach(() => {
    for (const back of undo) back()
    undo = []
    document.documentElement.removeAttribute('data-motion-tier')
  })

  /** 攒着的那些帧真的跑一遍(用来证「排到下一帧」也没有发生)。 */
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

  /**
   * 录下内联样式走过的每一步 —— FLIP 的**起点**只在中间那一笔上看得见
   * (钉住起点、强排一次、再钉终点,三笔写在同一个同步块里)。
   *
   * 收集必须写在回调里:`takeRecords()` 只交**还没派发**的那些,而
   * `await act(...)` 会把微任务冲掉,派发过的就再也拿不到了。
   */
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
      // 最后那一笔的「新值」没有下一条记录去当 oldValue,补上它。
      return [...seen, el.getAttribute('style') ?? '']
    }
  }

  /** 一次提交里挂 200 张卡 —— 真机上那一下是 916 张,病的形状一模一样。 */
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

  /**
   * **反证 ①**:把 rAF 里那句 `node.offsetHeight` 基线读加回去(= 修之前的样子),
   * 这一条当场红 —— 它数的就是「挂这一批卡总共读了几次几何」,rAF 跑完之后也算。
   */
  it('一次提交挂 200 张卡:offsetHeight / getBoundingClientRect 一次都不读', async () => {
    const { container } = await drawMany(200)
    expect(container.querySelectorAll('[data-tool-card]')).toHaveLength(200)
    expect(reads).toBe(0)
    // 也没有把账挪到下一帧:rAF 一发都没排(那正是第三轮 profile 判红的那一栏)。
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

    // 一本按元素记的账,漏销一格就是一条会话拆了之后还攥着 916 个 DOM 节点。
    unmount()
    expect(cardHeights.size).toBe(0)
    expect(observers.some((o) => o.targets.has(card))).toBe(false)
  })

  it('RO 报过之后再变结构:FLIP 的起点就是 RO 报的那个高', async () => {
    const { container } = await single()
    const card = cardOf(container)
    reportHeight(card, 100) // ← 浏览器排完版把尺寸交过来
    expect(reads).toBe(0) // 收下来这一手不读任何几何

    const seen = watchStyle(card)
    cardHeight = 140
    await open(rowOf(container, 'c1')) // 抽屉拉开 = structure 变了
    const styles = seen()

    // 「改后」同步量了一次(一次只发生在一张卡上,那一次非同步不可)。
    expect(reads).toBeGreaterThan(0)
    expect(card.style.height).toBe('140px')
    expect(styles.some((style) => style.includes('height: 100px'))).toBe(true)
  })

  it('RO 报的是 0(卡在跳渲的子树里):账不被冲掉,起点还是上一次那个真值', async () => {
    const { container } = await single()
    const card = cardOf(container)
    reportHeight(card, 100)
    reportHeight(card, 0) // content-visibility 跳渲那一格报的就是 0

    const seen = watchStyle(card)
    cardHeight = 140
    await open(rowOf(container, 'c1'))

    expect(seen().some((style) => style.includes('height: 100px'))).toBe(true)
  })

  /** 挂载后第一次结构变化就来 —— 账上还没有数,那就**直切**,不补一次同步读当起点。 */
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

/* ═══ 正文还没到手的那一格(2026-09-10 工单 5 ②)═══════════════════════ */

describe('大结果:卡上说它有多大,展开那一刻才取正文', () => {
  /** 页里那枚引用的形 —— 与 `data/page-results.ts` 挂上去的逐字相同。 */
  const deferred = (bytes: number, preview?: string) => ({
    '@toolResult': { toolCallId: 'c1', slot: 'result', bytes, hash: 'ab12', ...(preview ? { preview } : {}) },
  })

  it('行上右端说的是「结果 N,展开时取」,不是一段空白', async () => {
    const { container } = await draw([call('c1', 'bash', { result: deferred(40 * 1024) })])
    // 40960 B → `formatBytes` 念作 40 KB(≥10 不带小数;全壳唯一那只)。
    expect(container.textContent).toContain('40 KB')
    expect(rowOf(container, 'c1').getAttribute('data-tool-tone')).toBe('ok')
  })

  it('展开:摆后端摘的那段开头 + 说一句此刻的状态;没有会话就不去取', async () => {
    const { container } = await draw([call('c1', 'bash', { result: deferred(40 * 1024, '开头那一段') })])
    await open(rowOf(container, 'c1'))
    expect(container.textContent).toContain('开头那一段')
    // `ctx` 没有 sessionId(这块面此刻不属于任何会话)—— 说事实,不画取件动作。
    expect(container.textContent).toContain('40 KB')
    // **摘要不套代码块那层檐**:套上去就是让 200 字冒充整份结果。
    expect(container.querySelector('[data-block-kind="code"]')).toBeNull()
  })

  it('正文到手之后就是一张普通的卡 —— 引用那一格不再出现', async () => {
    const { container } = await draw([call('c1', 'bash', { result: '整段真的输出' })])
    await open(rowOf(container, 'c1'))
    expect(container.textContent).toContain('整段真的输出')
    expect(container.textContent).not.toContain('KB')
  })
})
