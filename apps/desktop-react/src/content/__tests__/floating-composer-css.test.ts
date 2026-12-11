import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

function block(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{`).exec(css)
  expect(match, `样式表里找不到行首的 ${selector}`).not.toBeNull()
  const at = match!.index + (css[match!.index] === '\n' ? 1 : 0)
  return css.slice(at, css.indexOf('}', at))
}

const shell = read('src/components/AppShell.module.css')
const leaf = read('src/content/kinds/ChatLeaf.module.css')
const chat = read('src/content/ChatStream.module.css')
const composer = read('src/composer/components/Composer.module.css')
const pill = read('src/content/FollowPill.module.css')
const tokens = read('src/styles/tokens.css')

describe('① 输入框浮起来,聊天区铺满', () => {
  it('落位带绝对定位贴底,且自己不接事件(不然它会吃掉底下正文的滚轮)', () => {
    const dock = block(leaf, '.composerDock')
    expect(dock).toMatch(/position:\s*absolute/)
    expect(dock).toMatch(/bottom:\s*0/)
    expect(dock).toMatch(/pointer-events:\s*none/)
    expect(block(leaf, '.composerDock > *')).toMatch(/pointer-events:\s*auto/)
  })

  it('Dock 不让位:外壳没有 data-dock-reserve 规则,输入框不再有第二条 bottom 覆写', () => {
    const rules = shell.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).not.toMatch(/data-dock-reserve/)
    expect(rules).not.toMatch(/--dock-reserve-/)
    expect(shell).not.toMatch(/data-dock-reserve='bottom'\]\s*\[data-composer-dock\]/)
    expect(shell).not.toMatch(/\.composerDock\s*\{/)
    expect(read('src/content/kinds/session.tsx')).toMatch(/data-composer-dock/)
  })
})

describe('② 气口:正文与玻璃上缘之间那 40px', () => {
  it('气口是一个 token,值 40px(09-04 用户拍板)', () => {
    expect(tokens).toMatch(/--composer-gap:\s*40px/)
  })

  it('滚动容器的底部内衬 = 输入框实高 + 气口,scroll-padding 同值', () => {
    const scroll = block(chat, '.scroll')
    expect(scroll).toMatch(/padding-block-end:\s*var\(--chat-bottom-inset\)/)
    expect(scroll).toMatch(/scroll-padding-block-end:\s*var\(--chat-bottom-inset\)/)
    const leaf = read('src/content/kinds/ChatLeaf.module.css')
    expect(block(leaf, '.chatArea')).toMatch(
      /--chat-bottom-inset:\s*calc\(var\(--composer-h\)\s*\+\s*var\(--composer-gap\)\)/,
    )
  })

  it('内容列的底部内边距归 0 —— 气口只许加一次', () => {
    expect(block(chat, '.column')).toMatch(/padding-block:\s*var\(--sp-6\)\s+0/)
  })

  it('输入框实高不是魔法数:token 里只有一个兜底 0,真值由 ResizeObserver 写', () => {
    expect(tokens).toMatch(/--composer-h:\s*0px/)
    expect(read('src/content/kinds/session.tsx')).toMatch(
      /setProperty\(name, `\$\{Math\.round\(px\)\}px`\)/,
    )
  })

  it('观察者回调只读不写:两格变量在下一帧写,不在 RO 派发循环里写(09-14)', () => {
    const src = read('src/content/kinds/session.tsx')
    expect(src).toMatch(/new ResizeObserver\(\(\) => coalescer\.schedule\(\)\)/)
    expect(src).not.toMatch(/new ResizeObserver\(measure\)/)
    expect(src).toMatch(/coalescer\.cancel\(\)/)
  })

  it('这个数只量静止部分:dock 底 − [data-composer-rest] 顶,抽屉不在里面', () => {
    const src = read('src/content/kinds/session.tsx')
    expect(src).toMatch(/write\('--composer-h', composerReserveOf\(dock\)\)/)
    expect(src).toMatch(/querySelector\('\[data-composer-rest\]'\)/)
    expect(src).toMatch(/dockRect\.bottom - rest\.getBoundingClientRect\(\)\.top/)
    expect(read('src/composer/components/Composer.tsx')).toMatch(/data-composer-rest=""/)
  })
})

describe('③ 玻璃(拍点 ⑪ 磨砂)', () => {
  it('底是半透明的 --glass + backdrop-filter 的 blur 与 saturate', () => {
    const panel = block(composer, '.panel')
    expect(panel).toMatch(/background:\s*var\(--glass\)/)
    expect(panel).toMatch(/backdrop-filter:\s*blur\(var\(--composer-blur\)\) saturate\(var\(--composer-saturate\)\)/)
    expect(panel).toMatch(/-webkit-backdrop-filter:/)
    expect(panel).toMatch(/border:\s*1px solid var\(--composer-glass-line\)/)
    expect(panel).toMatch(/box-shadow:\s*var\(--sh-2\)/)
  })

  it('抽屉开着 = 整块转不透明(清单是要读的,不能叠在正文上)', () => {
    const open = block(composer, '.panel:has(.drawerOpen)')
    expect(open).toMatch(/background:\s*var\(--surface-2\)/)
    expect(open).toMatch(/backdrop-filter:\s*none/)
    expect(open).toMatch(/-webkit-backdrop-filter:\s*none/)
  })

  it('抽屉高度上限 = min(既有上限, 中央区高度的 40%)', () => {
    expect(block(composer, '.pickScroll')).toMatch(
      /max-height:\s*min\(var\(--composer-drawer-max\), calc\(var\(--center-h, 200vh\) \* 0\.4\)\)/,
    )
  })
})

describe('④ 丸落在气口正中', () => {
  it('丸的 bottom = 输入框实高 + 气口一半 − 丸高一半', () => {
    expect(block(pill, '.slot')).toMatch(
      /bottom:\s*calc\(var\(--composer-h\) \+ var\(--composer-gap\) \/ 2 - var\(--btn-sm\) \/ 2\)/,
    )
  })

  it('丸那条带也不接事件 —— 它横跨整个聊天区', () => {
    expect(block(pill, '.slot')).toMatch(/pointer-events:\s*none/)
    expect(block(pill, '.backing')).toMatch(/pointer-events:\s*auto/)
  })

})
