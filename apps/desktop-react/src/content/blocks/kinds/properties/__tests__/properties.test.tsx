import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BlockView } from '../../../BlockView'
import type { BlockCtx } from '../../../registry'
import type { BlockModel } from '../../../../model/blocks'
import { blockSourceText } from '../../../shell/source'
import { useStageStore } from '../../../../../stage/store'

/**
 * frontmatter 属性表上屏(2026-11-26)。
 *
 * 这里量的是**四种值的画法**与注册表的接线:布尔是一颗只读勾选框、列表是一组片、
 * 数字与文本各在其位,键与值的顺序逐条对得上。样式与像素归真机;纯函数层
 * (YAML → 块)在 `markdown/__tests__/to-blocks.test.ts` 里已经钉过。
 */
beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

const ctx: BlockCtx = { messageId: 'msg', streaming: false }

function draw(block: BlockModel) {
  return render(<BlockView block={block} ctx={ctx} />)
}

describe('properties 块', () => {
  const model: BlockModel = {
    kind: 'properties',
    source: '---\ntitle: 标题\ndraft: true\ncount: 3\ntags: [a, b]\n---\n',
    entries: [
      { key: 'title', value: { type: 'text', text: '标题' } },
      { key: 'draft', value: { type: 'boolean', value: true } },
      { key: 'count', value: { type: 'number', text: '3' } },
      { key: 'tags', value: { type: 'list', items: ['a', 'b'] } },
    ],
  }

  it('注册表查得到:键与值按书写顺序成对画出来', () => {
    const { container } = draw(model)
    expect(container.querySelector('dl')).toBeTruthy()
    expect([...container.querySelectorAll('dt')].map((node) => node.textContent)).toEqual([
      'title',
      'draft',
      'count',
      'tags',
    ])
    expect(container.querySelectorAll('dd')).toHaveLength(4)
  })

  it('布尔是只读勾选框(读屏名走字典,点了不变)', () => {
    const { container } = draw(model)
    const box = screen.getByLabelText('已勾选') as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(box.getAttribute('aria-readonly')).toBe('true')
    expect(box.tabIndex).toBe(-1)
    expect(container.querySelectorAll('dd')[1].textContent).toBe('')
  })

  it('列表的每一项各是一片,数字与文本各是各的那一格', () => {
    const { container } = draw(model)
    const dds = [...container.querySelectorAll('dd')]
    expect(dds[0].textContent).toBe('标题')
    expect(dds[2].textContent).toBe('3')
    expect([...dds[3].querySelectorAll('span span')].map((node) => node.textContent)).toEqual(['a', 'b'])
  })

  it('「查看源码」拿到的是作者写的那几行,不是解析后的 JSON', () => {
    expect(blockSourceText(model)).toBe(model.kind === 'properties' ? model.source : '')
  })

  it('空值是一格空 dd —— 不补「—」(那会替作者说一句他没写的话)', () => {
    const { container } = draw({
      kind: 'properties',
      source: '---\nempty:\n---\n',
      entries: [{ key: 'empty', value: { type: 'text', text: '' } }],
    })
    expect(container.querySelector('dd')?.textContent).toBe('')
  })
})
