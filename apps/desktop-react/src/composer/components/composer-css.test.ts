import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'


const raw = readFileSync(
  resolve(process.cwd(), 'src/composer/components/Composer.module.css'),
  'utf8',
)

const css = raw.replace(/\/\*[\s\S]*?\*\//g, '')

function block(selector: string): string {
  const at = css.indexOf(`${selector} {`)
  expect(at, `样式表里找不到 ${selector}`).toBeGreaterThanOrEqual(0)
  const end = css.indexOf('}', at)
  return css.slice(at, end)
}

describe('可编辑区的光标形状(08-31 报障的产地)', () => {
  it.each([
    ['.input', '本体行的输入面'],
    ['.askFree', 'ask 形态里「其他」那一行'],
  ])('%s(%s)显式声明 cursor: text —— 不靠 auto 去猜', (selector) => {
    expect(block(selector)).toMatch(/cursor:\s*text/)
  })

  it.each([
    ['.input:empty::before', '输入面的占位符'],
    ['.askFree:empty::before', '「其他」那一行的占位符'],
  ])('%s(%s)是画出来的一句话,命中测试一律穿过去', (selector) => {
    expect(block(selector)).toMatch(/pointer-events:\s*none/)
  })
})

describe('抽屉候选列表:封顶 + 自己滚 + 不把滚动传给身后', () => {
  const scroll = () => block('.pickScroll')

  it('列表区有上限:既有 token 与「中央区的 40%」取小,两项都不许拍成像素数', () => {
    expect(scroll()).toMatch(/max-height:\s*min\(/)
    expect(scroll()).toMatch(/var\(--composer-drawer-max\)/)
    expect(scroll()).toMatch(/calc\(var\(--center-h, 200vh\) \* 0\.4\)/)
  })

  it('超出照常滚:纵向 auto', () => {
    expect(scroll()).toMatch(/overflow-y:\s*auto/)
  })

  it('滚到头不把滚动链传给身后的聊天流', () => {
    expect(scroll()).toMatch(/overscroll-behavior:\s*contain/)
  })

})

describe('抽屉是面板的第一格 · 固定高 · 只淡入', () => {
  const drawer = () => block('.drawer')

  it('① 抽屉没有自己的外框:不绝对定位、不画描边 / 圆角 / 底 / 影', () => {
    expect(drawer()).not.toMatch(/position:\s*absolute/)
    expect(drawer()).not.toMatch(/border(-radius)?:/)
    expect(drawer()).not.toMatch(/background:/)
    expect(drawer()).not.toMatch(/box-shadow:/)
    expect(block('.drawerOpen')).toMatch(/border-bottom:\s*var\(--bw-1\) solid var\(--line-1\)/)
  })

  it('① 的另一半:开着抽屉时面板只换材质,形一格不动', () => {
    const open = block('.panel:has(.drawerOpen)')
    expect(open).not.toMatch(/overflow/)
    expect(open).not.toMatch(/radius/)
    expect(open).not.toMatch(/border/)
    expect(block('.panel')).toMatch(/overflow:\s*hidden/)
  })

  it('② `@` / `/` 两位住户的框是**固定高**:token 与矮窗夹子两项都在', () => {
    expect(block('.drawerFixed')).toMatch(
      /height:\s*min\(var\(--composer-drawer-h\), calc\(var\(--center-h, 200vh\) \* 0\.5\)\)/,
    )
    expect(block('.drawerFixed .drawerBody')).toMatch(/height:\s*100%/)
    expect(block('.drawerFixed .pickScroll')).toMatch(/height:\s*100%/)
    expect(block('.drawerFixed .pickScroll')).toMatch(/max-height:\s*none/)
  })

  it('③ 高度一个过渡都没有,出现那一下只淡入(起点由 @starting-style 给)', () => {
    expect(drawer()).not.toMatch(/transition:/)
    expect(drawer()).not.toMatch(/grid-template-rows/)
    expect(block('.drawerOpen')).toMatch(
      /transition:\s*opacity var\(--dur-drawer\) var\(--ease-out\)/,
    )
    expect(block('.drawerOpen')).not.toMatch(/height/)
    expect(css).toMatch(/@starting-style\s*\{\s*\.drawerOpen\s*\{\s*opacity:\s*0;/)
  })

  it('③ 的另一半:关着时不占高、立刻消失', () => {
    expect(drawer()).toMatch(/display:\s*none/)
    expect(block('.drawerOpen')).toMatch(/display:\s*block/)
  })

  it('换底不带过渡:整块换材质与抽屉出现落在同一帧', () => {
    expect(block('.panel')).not.toMatch(/transition:[^;]*background/)
  })
})

describe('本体行两行布局 + 药丸永不折行(09-03 报障的产地)', () => {
  it('.writeRow 是竖排:输入面独占上行,四件退到工具行', () => {
    expect(block('.writeRow')).toMatch(/flex-direction:\s*column/)
  })

  it('.modelPill 永不换行,而且真的缩得下去(min-width: 0 解开自动最小尺寸)', () => {
    expect(block('.modelPill')).toMatch(/white-space:\s*nowrap/)
    expect(block('.modelPill')).toMatch(/min-width:\s*0/)
  })

  it('.modelPillLabel 是截断的产地(text-overflow 只认块级容器里的行内文本)', () => {
    expect(block('.modelPillLabel')).toMatch(/text-overflow:\s*ellipsis/)
  })

  it('.input 声明 white-space: pre-wrap —— 行尾那个空格看得见', () => {
    expect(block('.input')).toMatch(/white-space:\s*pre-wrap/)
  })

  it('.input 声明 min-width: 0 —— 长 URL 撑不宽这一行', () => {
    expect(block('.input')).toMatch(/min-width:\s*0/)
  })

  it.each([
    ['.toolsRight', '圆环 + 发送那一半'],
    ['.sendBtn', '发送键'],
  ])('%s(%s)不弯腰:flex: none', (selector) => {
    expect(block(selector)).toMatch(/flex:\s*none/)
  })

  it('.modelPillLevel 不弯腰、不换行 —— 窄下来先截名字,不先丢档位', () => {
    expect(block('.modelPillLevel')).toMatch(/flex:\s*none/)
    expect(block('.modelPillLevel')).toMatch(/white-space:\s*nowrap/)
  })
})

describe('模型抽屉两栏:只有列表滚,卡不滚', () => {
  it('两栏容器不滚;列表滚在 .pickScroll 里,卡只在自己那一格超高时兜底滚', () => {
    expect(block('.pickCols')).not.toMatch(/overflow/)
    expect(block('.modelCard')).toMatch(/overflow-y:\s*auto/)
  })

  it('面板定高(09-17 报障「选模型时高度会变」):高是一个 token,矮窗夹一半', () => {
    expect(block('.pickCols')).toMatch(
      /height:\s*min\(var\(--composer-model-drawer-h\), calc\(var\(--center-h, 200vh\) \* 0\.5\)\)/,
    )
  })

  it('列表格是相对定位那一格,列表在里面 absolute 铺满 —— 行高由卡定', () => {
    expect(block('.pickListCell')).toMatch(/position:\s*relative/)
    expect(block('.pickListCell .pickScroll')).toMatch(/position:\s*absolute/)
    expect(block('.pickListCell .pickScroll')).toMatch(/inset:\s*0/)
  })

  it('框已定高,列表格不另设保底也不另设封顶(否则会在框里留一条填不满的带)', () => {
    expect(block('.pickListCell')).toMatch(/min-height:\s*0/)
    expect(block('.pickListCell .pickScroll')).toMatch(/max-height:\s*none/)
  })

  it('列表与卡之间一根发丝线(它是分栏线,不是滚动槽)', () => {
    expect(block('.pickListCol')).toMatch(/border-right:\s*1px solid var\(--line-1\)/)
  })

  it('滚动条走 token 皮肤、悬停才显形,而且留着槽位不横抖', () => {
    expect(block('.pickScroll')).toMatch(/scrollbar-gutter:\s*stable/)
    expect(block('.pickScroll::-webkit-scrollbar-thumb')).toMatch(/background:\s*transparent/)
    expect(block('.pickScroll:hover::-webkit-scrollbar-thumb')).toMatch(
      /background:\s*var\(--scrollbar-thumb\)/,
    )
    expect(block('.pickScroll:hover::-webkit-scrollbar-thumb:hover')).toMatch(
      /background:\s*var\(--scrollbar-thumb-hover\)/,
    )
  })

  it('两栏塌一栏的阈值与 token 对得上,而且卡折到列表上方', () => {
    const threshold = /@container composerDrawer \(max-width:\s*(\d+)px\)/.exec(css)?.[1]
    expect(threshold, '样式表里找不到那条容器查询').toBeTruthy()
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
    const token = /--composer-pick-two-col:\s*(\d+)px/.exec(tokens)?.[1]
    expect(token).toBe(threshold)
    const narrow = css.slice(css.indexOf('@container composerDrawer'))
    expect(narrow).toMatch(/\.modelCard\s*\{[^}]*order:\s*1/)
    expect(narrow).toMatch(/\.pickListCol\s*\{[^}]*order:\s*2/)
  })

  it('容器是抽屉自己(不是窗口)—— 输入框在浮窗 / 窄舞台里各有各的宽', () => {
    expect(block('.drawerBody')).toMatch(/container:\s*composerDrawer \/ inline-size/)
  })
})

describe('命令行三格 + 参数幽灵占位(09-12)', () => {
  it('挤压律一:弯腰的是说明,名字与用法都不弯腰', () => {
    expect(block('.pickDesc')).toMatch(/flex:\s*1 1 auto/)
    expect(block('.pickDesc')).toMatch(/text-overflow:\s*ellipsis/)
    expect(block('.pickDesc')).toMatch(/white-space:\s*nowrap/)
    expect(block('.pickName')).toMatch(/flex:\s*none/)
    expect(block('.pickUsage')).toMatch(/flex:\s*none/)
  })

  it('窄档收掉用法(与两栏塌一栏同一个阈值,那个数只有一处来历)', () => {
    const at = css.indexOf('@container composerDrawer (max-width: 448px)')
    const second = css.indexOf('@container composerDrawer (max-width: 448px)', at + 1)
    expect(second).toBeGreaterThan(at)
    const block448 = css.slice(second, css.indexOf('\n}', second))
    expect(block448).toMatch(/\.pickUsage/)
    expect(block448).toMatch(/display:\s*none/)
  })

  it('幽灵占位点不中、选不中 —— 它是画出来的一句提示,不是能被点中的东西', () => {
    expect(block('.argGhost')).toMatch(/pointer-events:\s*none/)
    expect(block('.argGhost')).toMatch(/user-select:\s*none/)
    expect(block('.argGhost')).toMatch(/color:\s*var\(--text-4\)/)
  })
})
