import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render, screen } from '@testing-library/react'
import { TopBar } from '../TopBar'
import { AppShell } from '../AppShell'


const componentsDir = path.resolve(__dirname, '..')

const shellRoot = (): HTMLElement => {
  const el = document.querySelector('[data-focus-scope="root"]')
  if (!(el instanceof HTMLElement)) throw new Error('壳根没挂出来')
  return el
}
const cssCode = (name: string) =>
  readFileSync(path.join(componentsDir, name), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')

function block(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match ? match[1] : ''
}

describe('顶栏兼顶带:拖拽区', () => {
  it('红绿灯让位块是拖拽带的子孙 —— no-drag 只在同一分支上才生效', () => {
    render(<TopBar />)
    const bar = screen.getByTestId('topbar')
    const traffic = screen.getByTestId('topbar-traffic')
    expect(traffic.parentElement).toBe(bar)
  })

  it('让位块对读屏软件隐身:它是给原生控件腾的地方,不是页面内容', () => {
    render(<TopBar />)
    expect(screen.getByTestId('topbar-traffic').getAttribute('aria-hidden')).toBe('true')
  })

  it('带是 drag,带上每一件可点的都是 no-drag(漏一件=点它变拖窗,且静默)', () => {
    const css = cssCode('TopBar.module.css')
    expect(block(css, '.bar')).toMatch(/-webkit-app-region:\s*drag/)
    for (const sel of ['.traffic', '.trailing', '.lead']) {
      expect(block(css, sel), `${sel} 少了 no-drag`).toMatch(/-webkit-app-region:\s*no-drag/)
    }
    const stripCss = readFileSync(
      path.resolve(componentsDir, '../workbench/LeafStrip.module.css'),
      'utf-8',
    ).replace(/\/\*[\s\S]*?\*\//g, '')
    const strip = block(stripCss, ".chrome [data-look='soft']")
    expect(strip, '标签条自己的视口少了 no-drag').toMatch(/-webkit-app-region:\s*no-drag/)
    expect(block(stripCss, '.tabs[data-after]')).toMatch(/padding-inline-end:\s*var\(--strip-grab-w/)
    const tabsCss = readFileSync(
      path.resolve(componentsDir, '../workbench/TopBarTabs.module.css'),
      'utf-8',
    ).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(tabsCss).not.toMatch(/-webkit-app-region/)
    expect(block(tabsCss, '.band')).not.toMatch(/-webkit-app-region/)
    expect(block(tabsCss, '.group')).not.toMatch(/-webkit-app-region/)
  })

  it('标签组的 DOM 留在带子里 —— portal 出去 = 静默破拖拽区(坑 ①)', () => {
    render(<TopBar />)
    const bar = screen.getByTestId('topbar')
    const band = screen.getByTestId('topbar-tabs')
    expect(bar.contains(band)).toBe(true)
    expect(bar.contains(screen.getByTestId('topbar-trailing'))).toBe(true)
  })

  it('带没有左内衬:让位靠真元素,不靠 padding(app-region 只算内容盒)', () => {
    const bar = block(cssCode('TopBar.module.css'), '.bar')
    const padding = /padding:\s*([^;]+);/.exec(bar)?.[1].trim().split(/\s+/) ?? []
    expect(padding).toHaveLength(4)
    expect(padding[3]).toBe('0')
  })

  it('让位宽吃 token,不写字面 px(四轴·token 纪律)', () => {
    expect(block(cssCode('TopBar.module.css'), '.traffic')).toMatch(
      /width:\s*var\(--topbar-own-lead,\s*var\(--topbar-lead\)\)/,
    )
    expect(block(cssCode('AppShell.module.css'), '.shell')).toMatch(/--topbar-own-lead:\s*0px/)
    expect(block(cssCode('AppShell.module.css'), ".shell[data-left-shelf='closed']")).toMatch(
      /--topbar-own-lead:\s*var\(--topbar-lead\)/,
    )
    expect(block(cssCode('FullLayer.module.css'), '.lead')).toMatch(
      /width:\s*var\(--topbar-lead\)/,
    )
    const shellCss = cssCode('AppShell.module.css')
    expect(block(shellCss, '.shell')).toMatch(/--topbar-lead:\s*var\(--titlebar-traffic-w\)/)
    expect(block(shellCss, ".shell[data-host-fullscreen='true']")).toMatch(
      /--topbar-lead:\s*var\(--sp-4\)/,
    )
  })

  it('这台上没有灯(Windows / Linux / 浏览器壳)→ 让位归 0(W1-b,设计 §2.2)', () => {
    expect(block(cssCode('AppShell.module.css'), ".shell[data-host-traffic='none']")).toMatch(
      /--topbar-lead:\s*0px/,
    )
  })

  it('让位块 flex: none —— 被压缩就等于标题盖到灯上', () => {
    expect(block(cssCode('TopBar.module.css'), '.traffic')).toMatch(/flex:\s*none/)
  })

  it('让位块拉满带高 —— no-drag 摘的是面积,高 0 等于什么都没摘', () => {
    expect(block(cssCode('TopBar.module.css'), '.traffic')).toMatch(/align-self:\s*stretch/)
  })
})

describe('让位跟着红绿灯走(W2:那两格属性搬到了壳根)', () => {
  it('宿主说不在全屏 → 壳根不挂 data-host-fullscreen(让位是 80 那一档)', () => {
    render(<AppShell />)
    expect(shellRoot().hasAttribute('data-host-fullscreen')).toBe(false)
    expect(shellRoot().getAttribute('data-host-traffic')).toBe('none')
  })

  it('宿主报 darwin → 有灯,让位是 80 那一档(判据问宿主,不猜 UA)', () => {
    ;(window as unknown as { onethingHost?: unknown }).onethingHost = { platform: 'darwin' }
    try {
      render(<AppShell />)
      expect(shellRoot().hasAttribute('data-host-traffic')).toBe(false)
    } finally {
      delete (window as unknown as { onethingHost?: unknown }).onethingHost
    }
  })

  it('宿主报 win32 → 系统边框,壳里没有灯', () => {
    ;(window as unknown as { onethingHost?: unknown }).onethingHost = { platform: 'win32' }
    try {
      render(<AppShell />)
      expect(shellRoot().getAttribute('data-host-traffic')).toBe('none')
    } finally {
      delete (window as unknown as { onethingHost?: unknown }).onethingHost
    }
  })

  it('宿主推来全屏 → 壳根挂上 data-host-fullscreen(让位收到 --sp-4)', async () => {
    const handlers: ((v: boolean) => void)[] = []
    ;(window as unknown as { onethingHost?: unknown }).onethingHost = {
      onFullScreenChange: (h: (v: boolean) => void) => {
        handlers.push(h)
        return () => { handlers.splice(handlers.indexOf(h), 1) }
      },
    }
    try {
      render(<AppShell />)
      expect(handlers).toHaveLength(1)
      const { act } = await import('@testing-library/react')
      act(() => handlers[0](true))
      expect(shellRoot().getAttribute('data-host-fullscreen')).toBe('true')
      act(() => handlers[0](false))
      expect(shellRoot().hasAttribute('data-host-fullscreen')).toBe(false)
    } finally {
      delete (window as unknown as { onethingHost?: unknown }).onethingHost
    }
  })

  it('宽度过渡吃 --dur(动效档 none 会把它变直切),不写字面时长', () => {
    const traffic = block(cssCode('TopBar.module.css'), '.traffic')
    expect(traffic).toMatch(/transition:\s*width\s+var\(--dur\)/)
    expect(traffic).not.toMatch(/\d+m?s\b/)
  })
})

describe('铺满整扇窗:真全屏(W2 —— 「盖」这一档已退役)', () => {
  it('全屏层是 fixed —— 参考系是视口,不是内容栏', () => {
    expect(block(cssCode('FullLayer.module.css'), '.full')).toMatch(/position:\s*fixed/)
  })

  it('它铺满整扇窗、**不让顶栏**:顶上那 28px 是它自己的檐带,不是让位', () => {
    const full = block(cssCode('FullLayer.module.css'), '.full')
    expect(full).toMatch(/inset:\s*0/)
    expect(full).not.toMatch(/padding/)
    expect(block(cssCode('FullLayer.module.css'), '.strip')).toMatch(
      /height:\s*var\(--full-strip-h\)/,
    )
  })

  it('**层序推翻了「盖」那一档**:z 读 --z-full,而 --z-cover 全仓已无产地', () => {
    expect(block(cssCode('FullLayer.module.css'), '.full')).toMatch(/z-index:\s*var\(--z-full\)/)
    const tokens = readFileSync(
      path.join(componentsDir, '..', 'styles', 'tokens.css'),
      'utf-8',
    ).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(tokens).toMatch(/--z-full:\s*550/)
    expect(tokens).not.toMatch(/--z-cover/)
  })

  it('全屏层挂在壳的根上(在 </main> 之后)', () => {
    const shell = readFileSync(path.join(componentsDir, 'AppShell.tsx'), 'utf-8')
    const mainEnd = shell.indexOf('</main>')
    const full = shell.indexOf('<FullLayer />')
    expect(mainEnd).toBeGreaterThan(0)
    expect(full).toBeGreaterThan(mainEnd)
  })
})

describe('独立顶带已退役', () => {
  it('壳里第一件就是顶栏 —— 没有第二条带,内容从 y=0 起', () => {
    const shell = readFileSync(path.join(componentsDir, 'AppShell.tsx'), 'utf-8')
    const code = shell.replace(/\/\*[\s\S]*?\*\/|\{\/\*[\s\S]*?\*\/\}/g, '')
    expect(code).not.toMatch(/<TitleBar\b/)
    expect(code).not.toMatch(/from '\.\/TitleBar'/)
  })
})
