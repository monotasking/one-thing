import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { BlockView } from '../BlockView'
import type { BlockCtx } from '../registry'
import type { BlockModel, ListItemModel } from '../../model/blocks'
import { useStageStore } from '../../../stage/store'


vi.mock('../../code/highlight', () => ({
  loadHighlighter: () => Promise.resolve(undefined),
  highlight: () => undefined,
  HIGHLIGHT_THEME: 'onething-light',
  resetHighlighterForTest: () => undefined,
}))

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

const ctx: BlockCtx = { messageId: 'a1', streaming: false }
const text = (value: string) => [{ type: 'text' as const, text: value }]
const para = (value: string): BlockModel => ({ kind: 'paragraph', inline: text(value) })
const item = (blocks: BlockModel[], checked: boolean | null = null): ListItemModel => ({ blocks, checked })

function draw(block: BlockModel) {
  return render(<BlockView block={block} ctx={ctx} />)
}

describe('P1 六块上屏', () => {
  it('标题按级数画对标签', () => {
    const { container } = draw({ kind: 'heading', level: 2, inline: text('小标题') })
    expect(container.querySelector('h2')?.textContent).toBe('小标题')
  })

  it('列表:有序画 ol,无序画 ul,项按模型逐条', () => {
    const { container } = draw({ kind: 'list', ordered: true, items: [item([para('甲')]), item([para('乙')])] })
    expect(container.querySelectorAll('ol > li')).toHaveLength(2)
    expect(container.querySelectorAll('ol > li > p')).toHaveLength(2)
  })

  it('任务项(待办 E1):圆点位置画只读勾选框,点了不变;普通项没有框', () => {
    const { container } = draw({
      kind: 'list',
      ordered: false,
      items: [item([para('待做')], false), item([para('做完')], true), item([para('普通')])],
    })
    const boxes = [...container.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]')]
    expect(boxes.map((box) => box.checked)).toEqual([false, true])
    expect(boxes.every((box) => box.getAttribute('aria-readonly') === 'true' && box.tabIndex === -1)).toBe(true)
    fireEvent.click(boxes[0])
    expect(boxes[0].checked).toBe(false)
    const lis = [...container.querySelectorAll('ul > li')]
    expect(lis[2].querySelector('input')).toBeNull()
  })

  it('子列表是真嵌套:项里那个 list 块画成 <ul> 套 <ul>', () => {
    const nested: BlockModel = { kind: 'list', ordered: false, items: [item([para('子项')])] }
    const { container } = draw({
      kind: 'list',
      ordered: false,
      items: [item([para('父项')]), item([para('普通'), nested])],
    })
    const outer = container.querySelector('ul')!
    expect([...outer.children].filter((el) => el.tagName === 'LI')).toHaveLength(2)
    expect(outer.querySelector('li > ul > li')?.textContent).toBe('子项')
  })

  it('列表项递归回块视图 —— 项里的围栏真的画成代码块,不再是字面 ``` 文本', async () => {
    const { container } = draw({
      kind: 'list',
      ordered: false,
      items: [item([para('看这段:'), { kind: 'code', lang: 'lua', source: 'print(1)', closed: true }])],
    })
    await act(async () => undefined)
    const li = container.querySelector('ul > li')!
    expect(li.querySelector('[data-block-kind="code"]'), '项里应当有一个代码块的壳').toBeTruthy()
    expect(li.querySelector('pre')?.textContent).toBe('print(1)')
    expect(li.querySelector('header')?.textContent).toContain('lua')
    expect(li.textContent).not.toContain('```')
  })

  it('引用递归回块视图 —— 环形 import 在运行时成立(里面装的是代码块)', async () => {
    const { container } = draw({
      kind: 'quote',
      blocks: [{ kind: 'code', lang: 'ts', source: 'const a = 1', closed: true }],
    })
    await act(async () => undefined)
    expect(container.querySelector('blockquote')).toBeTruthy()
    expect(container.querySelector('[data-block-kind="code"]')).toBeTruthy()
    expect(container.textContent).toContain('const a = 1')
  })

  it('引用块**不许**有左竖线(全域禁令,而它是这条禁令最容易破的地方)', () => {
    const { container } = draw({ kind: 'quote', blocks: [{ kind: 'paragraph', inline: text('引') }] })
    const quote = container.querySelector('blockquote')
    const style = quote ? getComputedStyle(quote) : undefined
    expect(style?.borderLeftWidth || '0px').toBe('0px')
  })

  it('代码檐:左端是语言(小写 mono 灰),本体是素文本(高亮还没到)', async () => {
    const { container } = draw({ kind: 'code', lang: 'ts', source: 'const a = 1', closed: true })
    await act(async () => undefined)
    expect(container.querySelector('header')?.textContent).toContain('ts')
    expect(container.querySelector('pre')?.textContent).toBe('const a = 1')
    expect(screen.getByLabelText('复制源码')).toBeTruthy()
  })

  it('代码全量画出:超高也不裁断、不给展开钮', async () => {
    const proto = HTMLElement.prototype
    const scroll = vi.spyOn(proto, 'scrollHeight', 'get').mockReturnValue(4000)
    const client = vi.spyOn(proto, 'clientHeight', 'get').mockReturnValue(320)
    try {
      const source = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
      const { container } = draw({ kind: 'code', lang: 'ts', source, closed: true })
      await act(async () => undefined)
      expect(container.querySelector('pre')?.textContent).toContain('line 199')
      expect(screen.queryByText('展开')).toBeNull()
    } finally {
      scroll.mockRestore()
      client.mockRestore()
    }
  })

  it('表格:列头复制列、行头复制行、右上角复制 + 更多(下载与导出)', () => {
    const { container } = draw({
      kind: 'table',
      head: [text('名字'), text('数量')],
      rows: [[text('苹果'), text('3')], [text('梨'), text('5')]],
    })
    expect(container.querySelectorAll('thead th')).toHaveLength(2)
    expect(screen.getAllByLabelText('复制这一列')).toHaveLength(2)
    expect(screen.getAllByLabelText('复制这一行')).toHaveLength(2)
    expect(container.querySelectorAll('tbody td:not(:first-child) button')).toHaveLength(0)
    expect(screen.getByLabelText('复制 Markdown')).toBeTruthy()
    expect(screen.getByLabelText('更多动作')).toBeTruthy()
    expect(container.querySelector('[data-block-kind="table"]')?.getAttribute('data-eave')).toBe('hover')
  })

  it('行列全量画出:超高也不裁断、不给展开钮,几十列一列不少', () => {
    const proto = HTMLElement.prototype
    const scroll = vi.spyOn(proto, 'scrollHeight', 'get').mockReturnValue(4000)
    const client = vi.spyOn(proto, 'clientHeight', 'get').mockReturnValue(320)
    try {
      const cols = Array.from({ length: 40 }, (_, i) => text(`c${i}`))
      const { container } = draw({ kind: 'table', head: cols, rows: Array.from({ length: 100 }, () => cols) })
      expect(container.querySelectorAll('thead th')).toHaveLength(40)
      expect(container.querySelectorAll('tbody tr')).toHaveLength(100)
      expect(container.querySelectorAll('tbody tr:last-child td')).toHaveLength(40)
      expect(screen.queryByText('展开')).toBeNull()
    } finally {
      scroll.mockRestore()
      client.mockRestore()
    }
  })

  it('更多动作里是下载 CSV、下载 Markdown、复制 CSV', () => {
    draw({ kind: 'table', head: [text('a')], rows: [[text('1')]] })
    fireEvent.click(screen.getByLabelText('更多动作'))
    expect(screen.getByText('下载 CSV')).toBeTruthy()
    expect(screen.getByText('下载 Markdown')).toBeTruthy()
    expect(screen.getByText('复制 CSV')).toBeTruthy()
  })

  it('没有行列感应:悬到任何一格,表上都不写列号', () => {
    const { container } = draw({
      kind: 'table',
      head: [text('a'), text('b')],
      rows: [[text('1'), text('2')]],
    })
    const table = container.querySelector('table')!
    fireEvent.mouseEnter(container.querySelectorAll('thead th')[1])
    fireEvent.mouseEnter(container.querySelectorAll('tbody td')[1])
    expect(table.getAttribute('data-hover-col')).toBeNull()
  })

  it('数字列右对齐 + mono(判据是列里装的是什么)', () => {
    const { container } = draw({
      kind: 'table',
      head: [text('名字'), text('数量')],
      rows: [[text('苹果'), text('3')]],
    })
    const cells = Array.from(container.querySelectorAll('tbody td'))
    expect(cells[0].className).not.toContain('numeric')
    expect(cells[1].className).toContain('numeric')
  })

  it('图种认不出时兜到源码可见 —— 图源码一个字不少', () => {
    const { container } = draw({ kind: 'figure', figKind: 'plantuml', source: '@startuml' })
    expect(container.querySelector('[data-block-kind="figure"]')).toBeTruthy()
    expect(container.textContent).toContain('@startuml')
  })
})

describe('行内那一层(全仓一份)', () => {
  it('强调 / 行内码 / 删除线 / 链接各画各的标签', () => {
    const { container } = draw({
      kind: 'paragraph',
      inline: [
        { type: 'emphasis', strong: true, children: text('粗') },
        { type: 'emphasis', strong: false, children: text('斜') },
        { type: 'code', text: '码' },
        { type: 'strike', children: text('删') },
        { type: 'link', href: 'http://x', children: text('文') },
      ],
    })
    expect(container.querySelector('strong')?.textContent).toBe('粗')
    expect(container.querySelector('em')?.textContent).toBe('斜')
    expect(container.querySelector('code')?.textContent).toBe('码')
    expect(container.querySelector('s')?.textContent).toBe('删')
  })

  it('链接本批不是 `<a>`:不画 native title,目标地址走 ui/Tooltip', () => {
    const { container } = draw({
      kind: 'paragraph',
      inline: [{ type: 'link', href: 'http://x', children: text('文') }],
    })
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('[title]')).toBeNull()
    expect(container.textContent).toContain('文')
  })
})
