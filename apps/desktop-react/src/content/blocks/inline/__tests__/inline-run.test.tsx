import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { InlineRun } from '../InlineRun'
import { ReferenceHost } from '../../../../references/host-context'
import type { InlineNode } from '../../../model/inline'
import { useStageStore } from '../../../../stage/store'
import { configureLocalImagePort, resetLocalImageCacheForTest } from '../../../../data/local-image'
import { resetObsidianEmbedCacheForTest } from '../../../../data/obsidian-embed'

/**
 * 行内图那一支(2026-11-27 改)。
 *
 * 守两件事:①**取得到字节就画 `<img>`** —— README 的三枚徽章是同一段里的三行,
 * 画成芯片等于「图片变成一个链接」;②取不到时退回那颗芯片,它至少还说得清
 * 「这里有一张图、它叫什么、它在哪儿」,读屏那一句里有「图片」两个字。
 */
beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  resetLocalImageCacheForTest()
  resetObsidianEmbedCacheForTest()
  // 这里不测「后端读字节」那一路(它在 `data/local-image*` 与图片块那两组里):
  // 关掉读图那一格,本机图当场退回 `file://` —— 断言是同步的,不跟异步赛跑。
  configureLocalImagePort(null)
})

const draw = (nodes: InlineNode[]) => render(<InlineRun nodes={nodes} />)
const image = (url: string, alt = ''): InlineNode[] => [{ type: 'image', ref: { kind: 'url', url }, alt }]

describe('行内图 = 一张图', () => {
  it('网络图:直接是一张 `<img>`,src 就是那条地址', () => {
    const { container } = draw(image('https://x.com/a.png', '一只猫'))
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://x.com/a.png')
    expect(img?.getAttribute('alt')).toBe('一只猫')
  })

  it('同一段里三枚徽章(README 那种)→ 三张图,不是三颗芯片', () => {
    const { container } = draw([
      { type: 'text', text: '\n' },
      { type: 'image', ref: { kind: 'url', url: 'https://img.shields.io/badge/a' }, alt: 'A' },
      { type: 'text', text: '\n' },
      { type: 'image', ref: { kind: 'url', url: 'https://img.shields.io/badge/b' }, alt: 'B' },
      { type: 'text', text: '\n' },
      { type: 'image', ref: { kind: 'url', url: 'https://img.shields.io/badge/c' }, alt: 'C' },
    ])
    expect(container.querySelectorAll('img')).toHaveLength(3)
  })

  it('有文档位置:相对路径按它解开,画成真图', () => {
    const { container } = render(
      <ReferenceHost cwd="/notes">
        <InlineRun nodes={image('img/cat.png', '猫')} />
      </ReferenceHost>,
    )
    expect(container.querySelector('img')?.getAttribute('src')).toBe('file:///notes/img/cat.png')
  })

  it('读不到(相对路径 + 没有文档位置)→ 一颗芯片,名字说得出口', () => {
    draw(image('x.png', '一只猫'))
    expect(screen.getByLabelText('图片 一只猫').textContent).toBe('一只猫')
  })

  it('芯片的名字:alt 空就退到地址末段', () => {
    draw(image('pics/cat.png?v=2'))
    expect(screen.getByLabelText('图片 cat.png')).toBeTruthy()
  })

  it('芯片非交互:不是按钮、不挂 role', () => {
    draw(image('x.png', 'a'))
    const chip = screen.getByLabelText('图片 a')
    expect(chip.tagName).toBe('SPAN')
    expect(chip.getAttribute('role')).toBeNull()
  })

  it('图与字混排:字照常是纯文本,芯片只多一个词', () => {
    const { container } = draw([
      { type: 'text', text: '看这个 ' },
      { type: 'image', ref: { kind: 'url', url: 'x.png' }, alt: 'a' },
      { type: 'text', text: ' 好看吧' },
    ])
    expect(container.textContent).toBe('看这个 a 好看吧')
  })

  it('Obsidian 嵌入取不到(没有文档位置)→ 芯片上写名字', () => {
    draw([{ type: 'image', ref: { kind: 'embed', target: 'attachments/执行.png' }, alt: '' }])
    expect(screen.getByLabelText('图片 执行.png')).toBeTruthy()
  })
})
