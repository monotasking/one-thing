import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ThinkingSegment } from '../ThinkingSegment'
import { textLatest, textPreview, textToFrame } from '../assemble/text'
import { useStageStore } from '../../stage/store'


beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  vi.restoreAllMocks()
})

function selectSomething(): void {
  vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection)
}

const thought = () => screen.getByTestId('chat-thought')
const paragraphs = () => Array.from(thought().querySelectorAll('p'))

let lane = 0
function props(text: string, thinking: boolean) {
  const { blocks, tail } = textToFrame(`case${(lane += 1)}`, text, thinking)
  return {
    blocks,
    tail,
    thinking,
    preview: textPreview(blocks, tail),
    latest: textLatest(blocks, tail),
  }
}

function flow(id: string) {
  return (text: string, thinking = true) => {
    const { blocks, tail } = textToFrame(id, text, thinking)
    return {
      blocks,
      tail,
      thinking,
      preview: textPreview(blocks, tail),
      latest: textLatest(blocks, tail),
    }
  }
}

describe('思考段:同一段字的两个读法', () => {
  it('不流时默认收起,点一下展开', () => {
    render(<ThinkingSegment {...props('想了一些事', false)} />)
    expect(thought().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(thought())
    expect(thought().getAttribute('aria-expanded')).toBe('true')
  })

  it('展开后圈着字点一下 —— 不收(否则复制到一半这段就自己关了)', () => {
    render(<ThinkingSegment {...props('想了一些事', false)} />)
    fireEvent.click(thought())
    selectSomething()
    fireEvent.click(thought())
    expect(thought().getAttribute('aria-expanded')).toBe('true')
  })

  it('展开后在空选区处点一下 —— 收起', () => {
    render(<ThinkingSegment {...props('想了一些事', false)} />)
    fireEvent.click(thought())
    fireEvent.click(thought())
    expect(thought().getAttribute('aria-expanded')).toBe('false')
  })

  it('流式与否翻来翻去都不改开合 —— 自动折叠没有产地了(G 线 P1)', () => {
    const view = render(<ThinkingSegment {...props('正在想', true)} />)
    expect(thought().getAttribute('aria-expanded')).toBe('false')
    view.rerender(<ThinkingSegment {...props('想完了', false)} />)
    expect(thought().getAttribute('aria-expanded')).toBe('false')
  })

  it('用户在流式期间点开:落定之后它**还开着**(不被自动收回)', () => {
    const view = render(<ThinkingSegment {...props('正在想', true)} />)
    fireEvent.click(thought())
    expect(thought().getAttribute('aria-expanded')).toBe('true')
    view.rerender(<ThinkingSegment {...props('想完了', false)} />)
    expect(thought().getAttribute('aria-expanded')).toBe('true')
  })

  it('收起态那一行折成一行:原文的换行在这里读作一个空格', () => {
    render(<ThinkingSegment {...props('第一行\n第二行', false)} />)
    expect(thought().textContent).toBe('第一行 第二行')
  })

  it('键盘也能开合(整块是它自己的开关,没有另设小三角)', () => {
    render(<ThinkingSegment {...props('想了一些事', false)} />)
    fireEvent.keyDown(thought(), { key: 'Enter' })
    expect(thought().getAttribute('aria-expanded')).toBe('true')
  })

  it('思考段自报是消息里的思考组件,排版引擎据此让两段思考挨得更紧', () => {
    render(<ThinkingSegment {...props('想了一些事', false)} />)
    expect(thought().getAttribute('data-slot')).toBe('thought')
  })
})

const openIt = () => fireEvent.click(thought())

describe('分块流式(§4)', () => {
  it('分块渲染与「把所有块和尾拼起来」逐字相等(含换行)', () => {
    const frame = flow('join')
    frame('第一行\n')
    frame('第一行\n第二行\n')
    const text = '第一行\n第二行\n第三行\n还在写的那一截'
    const last = frame(text)
    expect(last.blocks.length).toBeGreaterThan(1)

    render(<ThinkingSegment {...last} />)
    openIt()
    expect(thought().textContent).toBe(text)
    expect(paragraphs().map((p) => p.textContent).join('')).toBe(text)
  })

  it('收起态只挂预览 —— DOM 里的思考字符 ≤ 260(正文根本不挂载)', () => {
    const text = `开头这一行\n${'思'.repeat(200_000)}`
    render(<ThinkingSegment {...props(text, false)} />)
    expect(thought().getAttribute('aria-expanded')).toBe('false')
    expect(thought().textContent!.length).toBeLessThanOrEqual(260)
    expect(paragraphs()).toHaveLength(1)
  })

  it('展开·流式中:两帧之间只有最后一个 <p> 换文本,前面的是同一个 DOM 节点', () => {
    const frame = flow('nodes')
    frame('甲行\n')
    const before = frame('甲行\n乙行\n活动尾巴')
    const view = render(<ThinkingSegment {...before} />)
    openIt()
    expect(thought().getAttribute('aria-expanded')).toBe('true')
    const nodesBefore = paragraphs()
    expect(nodesBefore).toHaveLength(3)
    const tailTextBefore = nodesBefore[2]!.textContent

    const after = frame('甲行\n乙行\n活动尾巴还在长')
    expect(after.blocks[0]).toBe(before.blocks[0])
    view.rerender(<ThinkingSegment {...after} />)

    const nodesAfter = paragraphs()
    expect(nodesAfter).toHaveLength(3)
    expect(nodesAfter[0]).toBe(nodesBefore[0])
    expect(nodesAfter[1]).toBe(nodesBefore[1])
    expect(nodesAfter.slice(0, 2).map((p) => p.textContent)).toEqual(['甲行\n', '乙行\n'])
    expect(nodesAfter[2]).toBe(nodesBefore[2])
    expect(tailTextBefore).toBe('活动尾巴')
    expect(nodesAfter[2]!.textContent).toBe('活动尾巴还在长')
  })

  it('新冻住一块时,前面那些块的 DOM 节点仍是同一批', () => {
    const frame = flow('grow')
    frame('一\n')
    const before = frame('一\n二\n尾')
    const view = render(<ThinkingSegment {...before} />)
    openIt()
    const firstBefore = paragraphs()[0]!

    const after = frame('一\n二\n尾巴\n新的尾')
    expect(after.blocks.length).toBeGreaterThan(before.blocks.length)
    view.rerender(<ThinkingSegment {...after} />)
    expect(paragraphs()[0]).toBe(firstBefore)
    expect(thought().textContent).toBe('一\n二\n尾巴\n新的尾')
  })
})

describe('收起态那一行:这块思考还在进行时看末尾,想完了看开头', () => {
  const LONG = `${'开头'.repeat(200)}\n${'中段'.repeat(200)}\n${'结尾'.repeat(200)}`
  const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

  it('这块思考还在进行:那一行挂的是**末尾**那一截,并报 data-live', () => {
    const p = props(LONG, true)
    render(<ThinkingSegment {...p} />)
    const line = thought().querySelector('p')!
    expect(line.getAttribute('data-live')).toBe('')
    expect(line.textContent).toBe(p.latest)
    expect(oneLine(LONG).endsWith(line.textContent!)).toBe(true)
    expect(oneLine(LONG).startsWith(line.textContent!)).toBe(false)
  })

  it('扫光挂在外壳那一格上,不挂在字上', () => {
    render(<ThinkingSegment {...props(LONG, true)} />)
    const box = thought().querySelector('p')!
    const line = box.firstElementChild!
    expect(box.hasAttribute('data-thinking-shimmer')).toBe(true)
    expect(line.hasAttribute('data-thinking-shimmer')).toBe(false)
  })

  it('这块思考想完了:换回**开头**那一截,`data-live` 不在了', () => {
    const p = props(LONG, false)
    render(<ThinkingSegment {...p} />)
    const line = thought().querySelector('p')!
    expect(line.hasAttribute('data-live')).toBe(false)
    expect(line.textContent).toBe(p.preview)
    expect(oneLine(LONG).startsWith(line.textContent!)).toBe(true)
  })

  it('两态的字里都没有换行符(钳一行在装配层做,不在排版层做)', () => {
    for (const thinking of [true, false]) {
      const p = props(LONG, thinking)
      expect(p.latest).not.toMatch(/\s\s|\n/)
      expect(p.preview).not.toMatch(/\s\s|\n/)
    }
  })

  it('两态都只挂 ≤240 字 —— 6 万字的思考在 DOM 里仍然是一行', () => {
    const huge = `开头这一行\n${'思'.repeat(60_000)}`
    const view = render(<ThinkingSegment {...props(huge, true)} />)
    expect(thought().textContent!.length).toBeLessThanOrEqual(240)
    view.rerender(<ThinkingSegment {...props(huge, false)} />)
    expect(thought().textContent!.length).toBeLessThanOrEqual(240)
  })

  it('整段短于 240 字:两态是同一段字(没有「换了内容」这回事)', () => {
    const short = '想了一下下'
    const live = props(short, true)
    const settled = props(short, false)
    expect(live.latest).toBe(short)
    expect(settled.preview).toBe(short)
  })
})

describe('textLatest:末尾那一截', () => {
  const block = (id: string, text: string) => ({ id, text })

  it('活动尾自己就够长:整截都从尾里切', () => {
    const tail = '尾'.repeat(500)
    expect(textLatest([block('b0', '历史')], tail)).toBe('尾'.repeat(240))
  })

  it('尾不够长:从**最后一块**往回借,拼起来正好 240', () => {
    const out = textLatest([block('b0', '甲'.repeat(100)), block('b1', '乙'.repeat(500))], '丙'.repeat(40))
    expect(out).toHaveLength(240)
    expect(out.endsWith('丙'.repeat(40))).toBe(true)
    expect(out).not.toContain('甲')
  })

  it('整段比 240 还短:原样交出去(短于一行时照常从左起的那一档)', () => {
    expect(textLatest([block('b0', '一二三')], '四五')).toBe('一二三四五')
  })

  it('换行折成一个空格,两端修掉 —— 交出去的就是一行', () => {
    const out = textLatest([block('b0', '甲\n\n乙')], '\n丙  丁\n')
    expect(out).toBe('甲 乙 丙 丁')
    expect(out).not.toMatch(/[\n\r\t]/)
  })

  it('末尾那一截折完仍然以原文的结尾收口(不是开头)', () => {
    const text = Array.from({ length: 40 }, (_, i) => `第 ${i} 行的字`).join('\n')
    const out = textLatest([block('b0', text)], '')
    const flat = text.replace(/\s+/g, ' ').trim()
    expect(flat.endsWith(out)).toBe(true)
    expect(flat.startsWith(out)).toBe(false)
  })

  it('**不吃历史**:一百万字的历史块在场,答案里一个字都没有它', () => {
    const history = Array.from({ length: 50 }, (_, i) => block(`b${i}`, '史'.repeat(20_000)))
    const out = textLatest([...history, block('last', '近'.repeat(300))], '新')
    expect(out).toHaveLength(240)
    expect(out).not.toContain('史')
  })
})
