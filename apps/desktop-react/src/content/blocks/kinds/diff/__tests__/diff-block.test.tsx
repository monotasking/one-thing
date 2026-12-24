import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { BlockView } from '../../../BlockView'
import type { BlockCtx } from '../../../registry'
import type { BlockModel } from '../../../../model/blocks'
import type { ProjectedToolCall } from '../../../../model/segments'
import { routeFence } from '../../../../markdown/fence'
import { resolveToolPresenter } from '../../../../tools/presenter'
import '../../../../tools/presenters'
import { useStageStore } from '../../../../../stage/store'
import { hunkCodeLines } from '../Diff'

vi.mock('../../../../code/highlight', () => ({
  loadHighlighter: () => Promise.resolve({}),
  highlight: (source: string, lang: string | null) =>
    lang === null
      ? undefined
      : source.split('\n').map((text) => [{ content: text, color: '#123456', offset: 0 }]),
  HIGHLIGHT_THEME: 'onething-light',
  resetHighlighterForTest: () => undefined,
}))


beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

const ctx: BlockCtx = { messageId: 'm1', streaming: false }
const draw = (block: BlockModel) => render(<BlockView block={block} ctx={ctx} />)

const DIFF = ['@@ -10,3 +10,4 @@ function boot()', ' keep', '-old line', '+new line', '+extra'].join('\n')

describe('diff 定稿形', () => {
  it('檐:类型词 diff + 文件路径 + ±统计色字(不是徽章:两枚字,颜色分开)', () => {
    const { container } = draw({
      kind: 'diff',
      file: 'src/app.ts',
      source: DIFF,
      hunks: [{ header: '@@ -1 +1 @@', newStart: 1, lines: [{ kind: 'add', text: 'a' }] }],
      stat: { add: 12, del: 3 },
    })
    const eave = container.querySelector('header')!
    expect(eave.textContent).toContain('diff')
    expect(eave.textContent).toContain('src/app.ts')
    expect(eave.textContent).toContain('+12')
    expect(eave.textContent).toContain('−3')
  })

  it('零是真值:`+0 −0` 照说', () => {
    const { container } = draw({
      kind: 'diff',
      source: '@@ -1 +1 @@\n ctx',
      hunks: [{ header: '@@ -1 +1 @@', newStart: 1, lines: [{ kind: 'ctx', text: 'ctx' }] }],
      stat: { add: 0, del: 0 },
    })
    expect(container.querySelector('header')?.textContent).toContain('+0')
  })

  it('hunk 头画成一行原文', () => {
    const { container } = draw(parsed())
    expect(container.textContent).toContain('@@ -10,3 +10,4 @@ function boot()')
  })

  it('增删行各自带上自己的类名(行底色由 CSS 认这一格)', () => {
    const { container } = draw(parsed())
    const rows = Array.from(container.querySelectorAll('[class*="line"]'))
    const classesOf = (text: string) =>
      rows.find((row) => row.textContent?.includes(text))?.className ?? ''
    expect(classesOf('new line')).toMatch(/lineAdd/)
    expect(classesOf('old line')).toMatch(/lineDel/)
    expect(classesOf('keep')).not.toMatch(/lineAdd|lineDel/)
  })

  it('+/− 符号在自己的格里(满饱和色上在它身上,不上在整行文字上)', () => {
    const { container } = draw(parsed())
    const signs = Array.from(container.querySelectorAll('[class*="sign"]')).map((n) => n.textContent)
    expect(signs).toEqual([' ', '−', '+', '+'])
  })

  const numbersOf = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-old-no], [data-new-no], [class*="line"]'))
      .filter((el) => el.className.includes('line'))
      .map((el) => [el.getAttribute('data-old-no'), el.getAttribute('data-new-no')])

  it('两列行号:旧号从 oldStart 推、新号从 newStart 推', () => {
    const { container } = draw(parsed())
    expect(numbersOf(container)).toEqual([
      ['10', '10'],
      ['11', null],
      [null, '11'],
      [null, '12'],
    ])
  })

  it('新增行不占旧文件的行号,删除行不占新文件的行号', () => {
    const { container } = draw(parsed())
    const rows = Array.from(container.querySelectorAll('[class*="line"]'))
    const add = rows.find((row) => row.textContent?.includes('new line'))!
    const del = rows.find((row) => row.textContent?.includes('old line'))!
    expect(add.hasAttribute('data-old-no')).toBe(false)
    expect(del.hasAttribute('data-new-no')).toBe(false)
  })

  it('碎片 diff 没有起始行号时两列都空着 —— 不编一个,但列仍在', () => {
    const { container } = draw(routeFence('diff', '+a\n-b', true))
    expect(numbersOf(container)).toEqual([
      [null, null],
      [null, null],
    ])
    expect(container.querySelector('pre')?.className).toMatch(/numBoth/)
  })

  it('有文件名就逐行上色,语言由扩展名说;没有文件名就是素文本', async () => {
    const withFile = draw({
      kind: 'diff',
      file: 'src/app.ts',
      source: DIFF,
      ...parsedShape(),
    })
    await waitFor(() =>
      expect(withFile.container.querySelectorAll('[class*="line"] span[style]').length).toBe(4),
    )
    expect(
      Array.from(withFile.container.querySelectorAll('[class*="line"]')).map((el) => el.textContent),
    ).toEqual([' keep', '−old line', '+new line', '+extra'])

    const noFile = draw(parsed())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(noFile.container.querySelectorAll('[class*="line"] span[style]').length).toBe(0)
  })

  it('动作只有一个:复制原始 diff 文本', () => {
    draw(parsed())
    expect(screen.getByLabelText('复制源码')).toBeTruthy()
  })
})

describe('两个产地,同一个块(P2 留账的钉子)', () => {
  const raw = '@@ -1,2 +1,2 @@\n-old\n+new'

  it('markdown 的 ```diff 围栏渲出 data-block-kind="diff"', () => {
    const { container } = draw(routeFence('diff', raw, true))
    expect(container.querySelector('[data-block-kind="diff"]')).toBeTruthy()
  })

  it('edit 工具的 detail 渲出同一个 data-block-kind="diff"', () => {
    const call = {
      id: 'c1',
      toolId: 'edit',
      toolName: 'edit',
      arguments: { path: '/repo/a.ts' },
      status: 'completed',
      timestamp: 1_700_000_000_000,
      changes: { filePath: '/repo/a.ts', diff: raw },
    } as unknown as ProjectedToolCall
    const [block] = resolveToolPresenter(call).detail(call)
    const { container } = draw(block)
    expect(container.querySelector('[data-block-kind="diff"]')).toBeTruthy()
  })

  it('同一段 diff 两个产地的正文逐字相同 —— 差别只在檐上的文件路径', () => {
    const fromMarkdown = draw(routeFence('diff', raw, true)).container
    const call = {
      id: 'c1',
      toolId: 'edit',
      toolName: 'edit',
      arguments: {},
      status: 'completed',
      timestamp: 1_700_000_000_000,
      changes: { diff: raw },
    } as unknown as ProjectedToolCall
    const [block] = resolveToolPresenter(call).detail(call)
    const fromTool = draw(block).container
    const bodyOf = (root: HTMLElement) => root.querySelector('[class*="diff"]')?.textContent
    expect(bodyOf(fromTool)).toBe(bodyOf(fromMarkdown))
  })
})

function parsed(): BlockModel {
  return routeFence('diff', DIFF, true)
}

function parsedShape() {
  const block = parsed() as Extract<BlockModel, { kind: 'diff' }>
  return { hunks: block.hunks, stat: block.stat }
}

describe('hunkCodeLines(纯函数)', () => {
  it('两个计数器各走各的:add 不动旧号,del 不动新号', () => {
    const lines = hunkCodeLines({
      oldStart: 10,
      newStart: 20,
      lines: [
        { kind: 'ctx', text: 'a' },
        { kind: 'del', text: 'b' },
        { kind: 'add', text: 'c' },
        { kind: 'ctx', text: 'd' },
      ],
    })
    expect(lines.map((line) => [line.oldNo, line.newNo, line.mark])).toEqual([
      [10, 20, undefined],
      [11, undefined, 'del'],
      [undefined, 21, 'add'],
      [12, 22, undefined],
    ])
  })

  it('起始号缺席 = 那一列整列空着(碎片 diff),改前改后各按自己那一版的颜色', () => {
    const lines = hunkCodeLines(
      { lines: [{ kind: 'add', text: 'x' }, { kind: 'del', text: 'y' }] },
      { after: [[{ content: 'x', color: '#1', offset: 0 }]], before: [[{ content: 'y', color: '#2', offset: 0 }]] },
    )
    expect(lines.map((line) => [line.oldNo, line.newNo])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ])
    expect(lines.map((line) => line.tokens?.[0]?.content)).toEqual(['x', 'y'])
  })
})
