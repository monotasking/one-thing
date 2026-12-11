import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { BlockShell } from '../shell/BlockShell'
import shellStyles from '../shell/BlockShell.module.css'
import { clearBlockLoaderCache } from '../shell/loader'
import { BlockView } from '../BlockView'
import { configureBlockRunPort } from '../shell/run-port'
import type { BlockCtx, BlockDef } from '../registry'
import type { BlockModel } from '../../model/blocks'
import { __resetLogForTests } from '../../../services/log'
import { dumpCrashes } from '../../../services/crash'
import { useStageStore } from '../../../stage/store'

let quiet: ReturnType<typeof vi.spyOn>
beforeAll(() => {
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterAll(() => quiet.mockRestore())

beforeEach(() => {
  __resetLogForTests()
  clearBlockLoaderCache()
  useStageStore.setState({ locale: 'zh' })
})

const ctx: BlockCtx = { messageId: 'a1', streaming: false }

const gate = { fail: true }

const bomb: BlockDef = {
  kind: 'code',
  presentation: 'object',
  stream: { midway: 'hold', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: () => {
    if (gate.fail) throw new Error('渲染器炸了')
    return <div data-testid="bomb-ok">画出来了</div>
  },
  chrome: () => ({ id: 'ts' }),
}

const codeModel: BlockModel = {
  kind: 'code',
  lang: 'ts',
  source: 'const answer = 42',
  closed: true,
}

describe('块体的滚动契约', () => {
  const css = readFileSync(
    resolve(process.cwd(), 'src/content/blocks/shell/BlockShell.module.css'),
    'utf8',
  )
  const declarations = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.trim())

  it('overscroll 只锁横轴:没有裸的双轴简写', () => {
    expect(declarations.filter((line) => /^overscroll-behavior\s*:/.test(line))).toEqual([])
    expect(declarations).toContain('overscroll-behavior-x: contain;')
  })

  it('纵向显式 hidden:横滚的 auto 不许把另一轴带成 auto', () => {
    expect(declarations).toContain('overflow-x: auto;')
    expect(declarations).toContain('overflow-y: hidden;')
  })

  it('遮罩只长在 .bodyClamped 上:.body 与 .bodyExpanded 一句都没有', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const at = (selector: string) => rules.indexOf(selector)
    const slice = (from: string, to: string) => rules.slice(at(from), at(to))
    expect(slice('.body {', '.bodyClamped {')).not.toContain('mask-image')
    expect(slice('.bodyClamped {', '.bodyExpanded {')).toContain('mask-image: linear-gradient(')
    expect(rules.slice(at('.bodyExpanded {')).split('}')[0]).not.toContain('mask-image')
  })

  it('横滚的本体自己撑成 max-content 块盒:code 与 diff 同一条配方', () => {
    for (const file of ['content/code/CodeLines.module.css', 'content/blocks/kinds/diff/Diff.module.css']) {
      const text = readFileSync(resolve(process.cwd(), 'src', file), 'utf8')
      const lines = text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((line) => line.trim())
      expect(lines, file).toContain('min-width: max-content;')
    }
  })
})

describe('单块错误边界:降级成源码,不是一张错误卡', () => {
  beforeEach(() => {
    gate.fail = true
  })

  it('渲染器抛错 → 原地画源码 + 一行说明', () => {
    render(<BlockShell def={bomb} model={codeModel} ctx={ctx} />)
    expect(screen.getByText('const answer = 42')).toBeTruthy()
    expect(screen.getByText('这块没画出来')).toBeTruthy()
    expect(screen.getByText('渲染器炸了')).toBeTruthy()
  })

  it('炸的是这一块,兄弟块照常画出来', () => {
    render(
      <>
        <BlockShell def={bomb} model={codeModel} ctx={ctx} />
        <BlockView block={{ kind: 'paragraph', inline: [{ type: 'text', text: '我还活着' }] }} ctx={ctx} />
      </>,
    )
    expect(screen.getByText('这块没画出来')).toBeTruthy()
    expect(screen.getByText('我还活着')).toBeTruthy()
  })

  it('记一条崩溃,现场名带上块 kind 与消息 id', () => {
    render(<BlockShell def={bomb} model={codeModel} ctx={ctx} />)
    const crashes = dumpCrashes()
    expect(crashes.length).toBeGreaterThan(0)
    expect(JSON.stringify(crashes)).toContain('block:code@a1')
  })

  it('模型没有 source 字段时,降级画的是模型本身(诚实兜底)', () => {
    render(
      <BlockShell
        def={{ ...bomb, kind: 'table' }}
        model={{ kind: 'table', head: [], rows: [] }}
        ctx={ctx}
      />,
    )
    expect(screen.getByText(/"kind": "table"/)).toBeTruthy()
  })
})

describe('懒加载失败与渲染抛错走同一条降级路', () => {
  it('loader 拒绝 → 源码可见', async () => {
    gate.fail = false
    const def: BlockDef = {
      ...bomb,
      kind: 'figure',
      loader: () => Promise.reject(new Error('拉不到 mermaid')),
    }
    render(<BlockShell def={def} model={codeModel} ctx={ctx} />)
    expect(await screen.findByText('const answer = 42')).toBeTruthy()
    expect(screen.getByText('拉不到 mermaid')).toBeTruthy()
  })
})

describe('檐与动作组', () => {
  beforeEach(() => {
    gate.fail = false
  })

  it('object 块画檐:左端 id + 右端动作;flow 块一个节点都不多加', () => {
    const { container } = render(
      <BlockView
        block={{ kind: 'source-fallback', reason: 'tool-default', source: '{}' }}
        ctx={ctx}
      />,
    )
    expect(screen.getByText('tool-default')).toBeTruthy()
    expect(screen.getByLabelText('复制源码')).toBeTruthy()

    const flow = render(
      <BlockView block={{ kind: 'paragraph', inline: [{ type: 'text', text: '一段字' }] }} ctx={ctx} />,
    )
    expect(flow.container.firstElementChild?.tagName).toBe('P')
    expect(container.querySelector('[data-block-kind="source-fallback"]')).toBeTruthy()
  })

  it('没有执行器的动词不露出(点了没反应比没这个钮更糟)', () => {
    const def: BlockDef = {
      ...bomb,
      actions: () => [
        { verb: 'copy', what: 'source', text: 'x' },
        { verb: 'download', what: 'png', filename: 'a.png' },
        { verb: 'zoom' },
      ],
    }
    render(<BlockShell def={def} model={codeModel} ctx={ctx} />)
    expect(screen.getByLabelText('复制源码')).toBeTruthy()
    expect(screen.queryByLabelText('更多动作')).toBeNull()
  })

  it('超过两个动作时,第三个起进 ⋯ 菜单', () => {
    const def: BlockDef = {
      ...bomb,
      actions: () => [
        { verb: 'copy', what: 'source', text: 'x' },
        { verb: 'copy', what: 'markdown', text: 'y' },
        { verb: 'copy', what: 'csv', text: 'z' },
      ],
    }
    render(<BlockShell def={def} model={codeModel} ctx={ctx} />)
    expect(screen.queryByText('复制 CSV')).toBeNull()
    fireEvent.click(screen.getByLabelText('更多动作'))
    expect(screen.getByText('复制 CSV')).toBeTruthy()
  })

  it('装了执行器:bash 块檐上「运行」在前、「复制源码」在后', () => {
    configureBlockRunPort({ run: () => Promise.resolve() })
    try {
      const { container } = render(
        <BlockView
          block={{ kind: 'code', lang: 'bash', source: 'ls -l', closed: true }}
          ctx={ctx}
        />,
      )
      const labels = [...container.querySelectorAll('header button')].map((el) =>
        el.getAttribute('aria-label'),
      )
      expect(labels).toEqual(['运行', '复制源码'])
      expect(screen.queryByLabelText('更多动作')).toBeNull()
    } finally {
      configureBlockRunPort(undefined)
    }
  })

  it('没装执行器:同一块 bash 只剩「复制源码」', () => {
    const { container } = render(
      <BlockView block={{ kind: 'code', lang: 'bash', source: 'ls -l', closed: true }} ctx={ctx} />,
    )
    const labels = [...container.querySelectorAll('header button')].map((el) =>
      el.getAttribute('aria-label'),
    )
    expect(labels).toEqual(['复制源码'])
  })

  it('点「运行」:请求带上声明那两格 + 壳补的现场两格', () => {
    const run = vi.fn(() => Promise.resolve())
    configureBlockRunPort({ run })
    try {
      render(
        <BlockView
          block={{ kind: 'code', lang: 'bash', source: '$ echo hi', closed: true }}
          ctx={{ messageId: 'a1', streaming: false, sessionId: 's-1', baseDir: '/tmp/doc' }}
        />,
      )
      fireEvent.click(screen.getByLabelText('运行'))
      expect(run).toHaveBeenCalledWith({
        shell: 'bash',
        script: 'echo hi',
        sessionId: 's-1',
        baseDir: '/tmp/doc',
      })
    } finally {
      configureBlockRunPort(undefined)
    }
  })

  it('查看源码是壳自己的状态:点一下换成源码,再点回去', () => {
    const def: BlockDef = { ...bomb, actions: () => [{ verb: 'view-source' }] }
    render(<BlockShell def={def} model={codeModel} ctx={ctx} />)
    expect(screen.getByTestId('bomb-ok')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('查看源码'))
    expect(screen.getByText('const answer = 42')).toBeTruthy()
    expect(screen.queryByTestId('bomb-ok')).toBeNull()

    fireEvent.click(screen.getByLabelText('收起源码'))
    expect(screen.getByTestId('bomb-ok')).toBeTruthy()
  })
})

describe('限高折叠:雾只在真被裁断时挂', () => {
  const bodyOf = (container: HTMLElement) =>
    container.querySelector(`.${shellStyles.body}`) as HTMLElement

  function fakeHeights(scrollHeight: number, clientHeight: number): () => void {
    const proto = window.HTMLElement.prototype
    const before = {
      scrollHeight: Object.getOwnPropertyDescriptor(proto, 'scrollHeight'),
      clientHeight: Object.getOwnPropertyDescriptor(proto, 'clientHeight'),
    }
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => clientHeight })
    return () => {
      if (before.scrollHeight) Object.defineProperty(proto, 'scrollHeight', before.scrollHeight)
      if (before.clientHeight) Object.defineProperty(proto, 'clientHeight', before.clientHeight)
    }
  }

  beforeEach(() => {
    gate.fail = false
  })

  it('没裁到的短块:不挂遮罩类,也没有展开钮', () => {
    expect(typeof shellStyles.bodyClamped).toBe('string')
    const { container } = render(<BlockShell def={bomb} model={codeModel} ctx={ctx} />)
    const body = bodyOf(container)
    expect(body.classList.contains(shellStyles.body)).toBe(true)
    expect(body.classList.contains(shellStyles.bodyClamped)).toBe(false)
    expect(screen.queryByText('展开')).toBeNull()
  })

  it('被裁断的高块:挂遮罩类 + 出展开钮;展开之后遮罩撤掉', () => {
    const restore = fakeHeights(400, 320)
    try {
      const { container } = render(<BlockShell def={bomb} model={codeModel} ctx={ctx} />)
      expect(bodyOf(container).classList.contains(shellStyles.bodyClamped)).toBe(true)

      fireEvent.click(screen.getByText('展开'))
      const expanded = bodyOf(container)
      expect(expanded.classList.contains(shellStyles.bodyExpanded)).toBe(true)
      expect(expanded.classList.contains(shellStyles.bodyClamped)).toBe(false)
    } finally {
      restore()
    }
  })
})
