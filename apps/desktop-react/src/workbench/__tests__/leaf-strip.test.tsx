import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { LeafStrip } from '../LeafStrip'
import { registerContentKind, resetContentKinds, stripHeaderPinnedOf } from '../kinds'
import { useStageStore } from '../../stage/store'
import { pinMacUserAgent } from '../../test/mac-ua'
import type { TabSpec } from '../../ui/Tabs'

/**
 * **檐上「头 + 标签」并排的那一形**(2026-10-26)。
 *
 * 起因是用户报的一句话:「模式切换在红绿灯这里,但是如果我打开了目录之后,他就被挤到下面了,
 * 请把模式切换始终固定在顶上」—— 会话总览那枚「聊天 / 编程」钮是 `ContentKind.stripHeader`
 * 交出来的头,而从前的判据是「叶里只有一格时头才画在檐上」,开一个目录之后叶里有了两格,
 * 它就退回正文顶上去了。
 *
 * 这一组守三件:
 *  ① 头自述钉住(`stripHeaderPinned`)时,叶里多格它也在檐上,与标签条并排;
 *  ② 头代表的那一格**不另画 tab**(同一个东西说两遍),其余格照常排队;
 *  ③ 只有一格时那一形一个字没变(头独占檐、檐上没有标签条)。
 */
beforeEach(() => {
  pinMacUserAgent()
  useStageStore.setState({ locale: 'zh' })
  resetContentKinds()
})

afterEach(() => {
  resetContentKinds()
})

const tabs: TabSpec[] = [
  { id: 'panel:sessions', label: '会话', icon: 'LayoutGrid' },
  { id: 'chat:1', label: '对话', icon: 'MessageSquare' },
]

function renderStrip(props: Partial<Parameters<typeof LeafStrip>[0]> = {}) {
  return render(
    <LeafStrip
      tabs={tabs}
      activeId="chat:1"
      chromeId="leaf-1"
      label="标签"
      onSelect={() => {}}
      onClose={() => {}}
      {...props}
    />,
  )
}

describe('钉住的那条头', () => {
  it('与标签条并排:头在檐上,每一格照旧有自己那格标签(能点回会话总览)', () => {
    const { container } = renderStrip({
      header: <div data-testid="pinned-head" />,
      headerTabId: 'panel:sessions',
    })
    const chrome = container.querySelector('[data-pane-chrome]') as HTMLElement
    expect(chrome.querySelector('[data-testid="pinned-head"]')).toBeTruthy()
    /* 并排那一形自述一格:`header` 只占自己内容那么宽,剩余宽度给标签条(CSS 读这一格)。 */
    expect(chrome.querySelector('[data-strip-header]')?.hasAttribute('data-strip-pinned')).toBe(true)
    /*
     * **两格都在**(2026-10-26 用户报「选了目录就回不去 sessions」):头代表的那一格
     * 也必须有自己那格标签 —— 头说的是「这块瓦的模式」,标签说的是「切到这块瓦」。
     */
    const rendered = [...chrome.querySelectorAll('[role="tab"]')].map((t) => t.textContent ?? '')
    expect(rendered).toHaveLength(2)
    expect(rendered.join('|')).toContain('会话')
    expect(rendered.join('|')).toContain('对话')
  })

  it('只有一格时头独占檐:檐上没有标签条(与从前逐字相同)', () => {
    const { container } = renderStrip({
      header: <div data-testid="solo-head" />,
      headerTabId: 'panel:sessions',
      tabs: [tabs[0]],
      activeId: 'panel:sessions',
    })
    const chrome = container.querySelector('[data-pane-chrome]') as HTMLElement
    expect(chrome.querySelector('[data-testid="solo-head"]')).toBeTruthy()
    expect(chrome.querySelector('[role="tablist"]')).toBeNull()
    expect(chrome.querySelector('[data-strip-header]')?.hasAttribute('data-strip-pinned')).toBe(false)
  })
})

describe('stripHeaderPinned:能力自述、叶读表', () => {
  it('答 true 的种类读得到;没登记 / 没自述的一律 false', () => {
    registerContentKind({
      id: 'pinned',
      singleton: false,
      title: (ref) => ({ text: ref.key }),
      icon: () => 'LayoutGrid',
      render: () => null,
      stripHeader: () => () => <div />,
      stripHeaderPinned: () => true,
    })
    registerContentKind({
      id: 'plain',
      singleton: false,
      title: (ref) => ({ text: ref.key }),
      icon: () => 'FileText',
      render: () => null,
      stripHeader: () => () => <div />,
    })
    expect(stripHeaderPinnedOf({ kind: 'pinned', key: 'a' })).toBe(true)
    expect(stripHeaderPinnedOf({ kind: 'plain', key: 'a' })).toBe(false)
    expect(stripHeaderPinnedOf({ kind: 'nothing-here', key: 'a' })).toBe(false)
    expect(stripHeaderPinnedOf(null)).toBe(false)
  })
})
