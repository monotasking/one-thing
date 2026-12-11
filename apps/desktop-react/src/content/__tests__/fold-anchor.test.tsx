import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'


const shellSrc = (rel: string) =>
  readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

const shellPath = (rel: string) =>
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), rel)

describe('两条老通道退役', () => {
  it('文件没了', () => {
    expect(existsSync(shellPath('../fold-intent.ts'))).toBe(false)
    expect(existsSync(shellPath('../expand-intent.ts'))).toBe(false)
  })

  it('全流里没有一处还在引它们', () => {
    for (const rel of ['../ChatStream.tsx', '../ThinkingSegment.tsx', '../tools/ToolCard.tsx',
      '../CompactSeam.tsx', '../viewport/use-viewport-anchor.ts']) {
      const src = shellSrc(rel)
      expect(src).not.toMatch(/fold-intent|expand-intent/)
      expect(src).not.toMatch(/useNoteFold|useNoteUserExpand/)
    }
  })

  it('引擎那一侧的窗口收成一格(`IntentWindow` 里没有第二格展开窗)', () => {
    const src = shellSrc('../viewport/intent-window.ts')
    expect(src).toMatch(/#hold: Hold \| undefined/)
    expect(src).not.toMatch(/#expandUntil/)
    expect(src).not.toMatch(/noteExpand|clearExpand|expanding\(/)
  })
})

describe('聊天流那一头:折叠分支只写 scrollTop,不改布局', () => {
  const src = shellSrc('../viewport/anchor.ts')
  const portSrc = shellSrc('../viewport/scroll-port.ts')

  it('锚是「视口内第一块在读的东西」,座位垫块不算', () => {
    const one = /function firstVisibleChild\(([\s\S]*?)\n\}/.exec(portSrc)?.[1] ?? ''
    expect(one).not.toBe('')
    expect(one).toMatch(/hasAttribute\(SEAT_ATTR\)/)
    expect(one).toMatch(/getBoundingClientRect\(\)\.bottom > top/)
  })

  it('一层不够就往里钻,直到某一件**整个**落在视口上缘之下', () => {
    const fn = /pickFoldAnchor\(\): AnchoredElement \| undefined \{([\s\S]*?)\n {2}\}/.exec(portSrc)?.[1] ?? ''
    expect(fn).not.toBe('')
    expect(fn).toMatch(/depth < FOLD_ANCHOR_DEPTH/)
    expect(fn).toMatch(/firstVisibleChild\(cursor, top\)/)
    expect(fn).toMatch(/getBoundingClientRect\(\)\.top >= top - 1\) break/)
  })

  it('一层里的查找是二分(同层 `bottom` 单调),不是逐个扫', () => {
    const one = /function firstVisibleChild\(([\s\S]*?)\n\}/.exec(portSrc)?.[1] ?? ''
    expect(one).toMatch(/const mid = \(lo \+ hi\) >> 1/)
    expect(one).not.toMatch(/for \(const /)
  })

  it('折叠分支里除了 scrollTop 与两格记账,不碰别的', () => {
    const branch = /const hold = this\.#intents\.current\(([\s\S]*?)\n {4}let contentGrew/.exec(src)?.[1] ?? ''
    expect(branch).not.toBe('')
    expect(branch).toMatch(/port\.setTop\(Math\.max\(0, port\.top \+ drift\), 'user-toggle'\)/)
    expect(branch).not.toMatch(/\.style\./)
    expect(branch).not.toMatch(/writeSeat\(\)/)
  })

  it('补不动了就让内容动:`scrollTop` 夹在 0', () => {
    expect(src).toMatch(/Math\.max\(0, port\.top \+ drift\)/)
  })
})

describe('思考段:收尾那一下是高度过渡,不是跳回去', () => {
  const src = shellSrc('../ThinkingSegment.tsx')

  it('机制复用 `ui/flip-height`,账本是这一族自己那本', () => {
    expect(src).toMatch(/useFlipHeight\(boxRef, expanded \? 'open' : 'closed'/)
    expect(src).toMatch(/book: thoughtHeights/)
    expect(src).toMatch(/durVar: '--dur-card-flip'/)
  })

  it('开合在改状态之前同步报一句,`setExpanded` 吃的是它的返回值', () => {
    expect(src).toMatch(/const report = useGeometryReport\(\)/)
    expect(src).toMatch(/onOpenChange=\{\(open\) => setExpanded\(report\.toggle\(\{/)
    expect(src).toMatch(/el: boxRef\.current/)
  })

  it('动效档「无」照报,只是那一段过渡长度是 0', () => {
    expect(src).toMatch(/durationMs: currentMotionTier\(\) === 'none' \? 0 : CARD_FLIP_MS/)
    expect(src).not.toMatch(/useNoteFold/)
    expect(src).not.toMatch(/useNoteUserExpand/)
  })

  it('`data-slot` / `data-testid` 仍与 role=button 在同一个元素上(取件口没搬家)', () => {
    const trigger = /<FoldTrigger([\s\S]*?)>/.exec(src)?.[1] ?? ''
    expect(trigger).toMatch(/ref=\{boxRef\}/)
    expect(trigger).toMatch(/data-slot="thought"/)
    expect(trigger).toMatch(/data-testid="chat-thought"/)
  })
})
