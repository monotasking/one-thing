import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * 09-04 用户令「让它不透明」:粘顶节头要有底,行从底下滚过不许透出来 —— 那条随
 * 2026-10-27「节头当普通 item」一起撤了。今天钉的是:节头不画底,悬停不变样。
 * jsdom 不排版,守在样式表源文本上(剥注释后判)。
 */
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const read = (rel: string) => strip(readFileSync(path.join(__dirname, rel), 'utf-8'))
const block = (css: string, selector: string) => css.slice(css.indexOf(selector)).split('}')[0]

/*
 * **节头改成普通 item**(2026-10-27 用户:「整个 sessions 的 item,hover 动画和 active
 * 动画都要和 session item 一样」),**没有悬停效果**。
 *
 * 它不粘顶、不铺底,所以也不会挡列表那块 z-index: 0 的薄膜;而组头本身**不接**
 * 那块膜(判据在 `SessionSidebar.tsx` 的 `handlePointerOver`),悬停不变样。
 */
describe('节头当普通 item 用', () => {
  it('自己不铺底、不粘顶', () => {
    const head = block(read('SectionHead.module.css'), '.head {')
    expect(head).not.toMatch(/background(-color)?:/)
    expect(head).not.toMatch(/position:\s*sticky/)
  })

  it('常规字重、次要字色,悬停不变样', () => {
    const css = read('SectionHead.module.css')
    const head = block(css, '.head {')
    expect(head).toMatch(/font-weight:\s*400/)
    expect(head).toMatch(/color:\s*var\(--text-2\)/)
    expect(css).not.toMatch(/\.head:hover( \.label)? \{/)
  })

  /*
   * ── 09-12 方向 A:箭头挪到行尾,而且**悬停或已折叠才显**(正本 §3.1)────────
   * 「已折叠才显」是这一格的要点:一节收起来之后,屏幕上除了「少了一片行」没有
   * 任何东西说明它是被收起来的(而不是空的)—— 那时箭头是**状态显示**。
   * 显形只动 opacity、常驻在流里:条件渲染或 display 切换会让节名在悬停那一刻
   * 左右跳一格(无位移原则)。
   */
  it('箭头在行尾、常驻在流里、只在悬停或键盘聚焦时显(只动 opacity)', () => {
    const css = read('SectionHead.module.css')
    const caret = block(css, '.caret {')
    expect(caret).toMatch(/opacity:\s*0/)
    expect(caret).toMatch(/transition:\s*opacity/)
    // 节名是这一行唯一的弯腰件 —— 它吸满剩余空间,箭头因此被挤到行尾。
    expect(block(css, '.label {')).toMatch(/flex:\s*1 1 auto/)
    expect(css).not.toMatch(/\.head\[aria-expanded='false'\] \.caret\s*[,{]/)
    expect(css).toMatch(/\.head:focus-visible \.caret/)
    expect(css).toMatch(/\.head:hover \.caret/)
  })

  /*
   * 粘顶的高与滚动容器的 `scroll-padding-top` 是**同一个数**:不告诉滚动容器
   * 「上面那一行被节头占着」,键盘走到视口外的行会被停在节头底下(环在、行看不见)。
   * 两种形各有各的节头高,所以这一对**要逐档对上**。
   */
  /*
   * **组头与会话行同高**(2026-10-27 用户:「组头的高度和普通 item 不一样,调成一样」)。
   * 从前这里钉的是 `--expose-sec-h`(26,比行矮 2)—— 那 2px 让两块薄膜扫下来一眼
   * 就看出来不齐。现在两个都读 `--sidebar-row-h` 这一族真正的产地。
   */
  it('组头与会话行同高,滚动边界逐档跟着它走', () => {
    const head = read('SectionHead.module.css')
    const tree = read('SessionTree.module.css')
    expect(block(head, '.head {')).toMatch(/height:\s*var\(--sidebar-row-h\)/)
    expect(block(tree, '.scroll {')).toMatch(
      /scroll-padding-top:\s*calc\(var\(--expose-sec-h\) \+ var\(--expose-row-gap\)\)/,
    )
    // 总览形那一档:两边一起回到 --list-row-h。
    expect(head).toMatch(/@container expose \(min-width: 761px\)[\s\S]*height:\s*var\(--list-row-h\)/)
    expect(tree).toMatch(
      /@container expose \(min-width: 761px\)[\s\S]*scroll-padding-top:\s*calc\(var\(--list-row-h\) \+ var\(--expose-row-gap\)\)/,
    )
  })

  /*
   * 「第一节让 4 而不是 10」由**列表**重定义那格 token(自定义属性会继承),
   * 而不是写一条跨 CSS Module 去点节头类名的规则(名字带哈希,点不到)。
   */
  it('第一节的上边距由列表重定义 token,节头那条规则一个字不用改', () => {
    expect(block(read('SectionHead.module.css'), '.head {')).toMatch(
      /margin:\s*var\(--expose-sec-lead\) 0 0/,
    )
    expect(read('SessionTree.module.css')).toMatch(
      /\.section:first-child \{\s*--expose-sec-lead:\s*var\(--sp-1\)/,
    )
  })

  it('收起的组与下一组贴着,展开的组下面照旧留一段', () => {
    expect(read('SessionTree.module.css')).toMatch(
      /\.section:has\(> :only-child\) \+ \.section \{\s*--expose-sec-lead:\s*0px/,
    )
  })

  it('自动化与项目两组和下面的分组隔得更开,收起时也一样', () => {
    const css = read('SessionTree.module.css')
    const apart = css.indexOf(".section[data-apart] + .section:not([data-apart])")
    expect(block(css, ".section[data-apart] + .section:not([data-apart])")).toMatch(/--expose-sec-lead:\s*var\(--expose-apart-lead\)/)
    expect(apart).toBeGreaterThan(css.indexOf('.section:has(> :only-child)'))
  })

  it('四个 Placement 宿主各自声明 --surface-host,且声明在真正铺内容底的那一格上(同块同色)', () => {
    // W2:`CoverLayer` 退役,`FullLayer` 顶上 —— 同一条判据,同一个位置。
    for (const host of ['FloatWindow', 'EdgeShelf', 'StageOverlay', 'FullLayer']) {
      const css = read(`../../components/${host}.module.css`)
      const blocks = css.split('}').filter((b) => b.includes('--surface-host:'))
      expect(blocks.length, host).toBe(1)
      const n = blocks[0].match(/--surface-host:\s*var\(--surface-(1|2|shelf)\)/)?.[1]
      expect(n, host).toBeDefined()
      // 声明所在的块自己就得铺着同一层面 —— 09-04「背景色很奇怪」:边架把它声明在
      // surface-1 的外壳上,而内容底 .body 是 surface-2,节头就成了一块异色。
      expect(blocks[0], host).toMatch(new RegExp(`background:\\s*var\\(--surface-${n}\\)`))
    }
  })

  it('架子的外壳与身子是同一层面,收起后的细梁不会多出一档底色', () => {
    const css = read('../../components/EdgeShelf.module.css')
    expect(css).toMatch(/\.shelf \{[^}]*background:\s*var\(--surface-shelf\)/)
    expect(css).toMatch(/\.body \{[^}]*background:\s*var\(--surface-shelf\)/)
  })
})
