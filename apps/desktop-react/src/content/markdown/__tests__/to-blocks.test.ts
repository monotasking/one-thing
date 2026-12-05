import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '../parse'
import { routeFence, isFigureLang } from '../fence'
import type { BlockModel } from '../../model/blocks'
import { inlineText } from '../../model/inline'

/**
 * 翻译表的单测 —— **逐节点**,外加那条「表外一律 source-fallback」的总纪律。
 *
 * 全是纯函数,jsdom 都不用起:mdast 进,块出。这正是把解析摆在 `markdown/` 而不是
 * 摆在组件里换来的东西。
 */

const blocks = (text: string): BlockModel[] => parseMarkdown(text).map((entry) => entry.block)
const one = (text: string): BlockModel => blocks(text)[0]

describe('翻译表:mdast → BlockModel', () => {
  it('段落:软换行留在 text 节点里(段落不因单个换行结束)', () => {
    expect(one('第一行\n第二行')).toEqual({
      kind: 'paragraph',
      inline: [{ type: 'text', text: '第一行\n第二行' }],
    })
  })

  it('空行是段落边界,偏移是源里的真偏移', () => {
    expect(parseMarkdown('a\n\nb').map((entry) => entry.offset)).toEqual([0, 3])
  })

  it('标题一到三级原样,更深的钳到 3', () => {
    expect(blocks('# a\n\n## b\n\n### c\n\n#### d\n\n###### e').map((block) =>
      block.kind === 'heading' ? block.level : block.kind,
    )).toEqual([1, 2, 3, 3, 3])
  })

  it('行内五件:强调 / 行内码 / 链接 / 删除线 / 硬换行', () => {
    expect(one('**粗** *斜* `码` [文](http://x) ~~删~~')).toEqual({
      kind: 'paragraph',
      inline: [
        { type: 'emphasis', strong: true, children: [{ type: 'text', text: '粗' }] },
        { type: 'text', text: ' ' },
        { type: 'emphasis', strong: false, children: [{ type: 'text', text: '斜' }] },
        { type: 'text', text: ' ' },
        { type: 'code', text: '码' },
        { type: 'text', text: ' ' },
        { type: 'link', href: 'http://x', children: [{ type: 'text', text: '文' }] },
        { type: 'text', text: ' ' },
        { type: 'strike', children: [{ type: 'text', text: '删' }] },
      ],
    })
  })

  it('硬换行翻成一个 `\\n`(段落是 pre-wrap 画的,不需要一个 br 节点)', () => {
    expect(one('a  \nb')).toEqual({
      kind: 'paragraph',
      inline: [{ type: 'text', text: 'a\nb' }],
    })
  })

  it('列表:有序 / 无序各自认得,一项是一串块', () => {
    expect(one('- a\n- b')).toEqual({
      kind: 'list',
      ordered: false,
      items: [
        { blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: 'a' }] }], checked: null },
        { blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: 'b' }] }], checked: null },
      ],
    })
    expect(one('1. a\n2. b')).toMatchObject({ kind: 'list', ordered: true })
  })

  it('子列表是项内的一个 list 块 —— 真嵌套,顺序与记号各归各层(2026-11-26)', () => {
    const list = one('- a\n  - a1\n- b')
    expect(list).toEqual({
      kind: 'list',
      ordered: false,
      items: [
        {
          blocks: [
            { kind: 'paragraph', inline: [{ type: 'text', text: 'a' }] },
            {
              kind: 'list',
              ordered: false,
              items: [{ blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: 'a1' }] }], checked: null }],
            },
          ],
          checked: null,
        },
        { blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: 'b' }] }], checked: null },
      ],
    })
    // 子列表的有序性属于它自己,不会被父列表吞掉
    expect(one('- a\n  1. a1\n- b')).toMatchObject({
      items: [
        { blocks: [{ kind: 'paragraph' }, { kind: 'list', ordered: true }] },
        { blocks: [{ kind: 'paragraph' }] },
      ],
    })
  })

  it('子列表之后的本项内容留在它后面 —— 不再被抬到子项之前', () => {
    const list = one('- a\n  - a1\n\n  尾部段落\n- b')
    expect(list.kind === 'list' && list.items[0].blocks.map((block) => block.kind)).toEqual([
      'paragraph',
      'list',
      'paragraph',
    ])
    expect(list.kind === 'list' && list.items[0].blocks[2]).toEqual({
      kind: 'paragraph',
      inline: [{ type: 'text', text: '尾部段落' }],
    })
    // 子项仍然只在那个子列表里,不是父列表的同层兄弟
    expect(list.kind === 'list' && list.items).toHaveLength(2)
  })

  it('GFM 任务项:checked 是 true / false,普通项是 null(嵌套项归它自己的列表)', () => {
    const list = one('- [ ] 待做\n- [x] 做完\n- 普通\n  - [X] 嵌套做完')
    expect(list.kind === 'list' && list.items.map((item) => item.checked)).toEqual([false, true, null])
    expect(list.kind === 'list' && list.items[2].blocks[1]).toMatchObject({
      kind: 'list',
      items: [{ checked: true }],
    })
  })

  it('GFM 表:第一行是表头,其余是数据行', () => {
    expect(one('| a | b |\n|---|---|\n| 1 | 2 |')).toEqual({
      kind: 'table',
      head: [[{ type: 'text', text: 'a' }], [{ type: 'text', text: 'b' }]],
      rows: [[[{ type: 'text', text: '1' }], [{ type: 'text', text: '2' }]]],
    })
  })

  it('引用 → quote 块,里面照样是块(嵌套 = 注册表复用)', () => {
    expect(one('> 一段\n>\n> ```js\n> x\n> ```')).toMatchObject({
      kind: 'quote',
      blocks: [{ kind: 'paragraph' }, { kind: 'code', lang: 'js' }],
    })
  })

  it('围栏:闭合的 closed:true,没闭合的 closed:false(流式契约的判据)', () => {
    expect(one('```ts\nconst a = 1\n```')).toEqual({
      kind: 'code',
      lang: 'ts',
      source: 'const a = 1',
      closed: true,
    })
    expect(one('```ts\nconst a = 1\n')).toMatchObject({ closed: false })
  })

  it('缩进代码块天然是闭合的(它没有围栏,由下一行不缩进结束)', () => {
    expect(one('    const a = 1\n')).toMatchObject({ kind: 'code', closed: true, lang: null })
  })
})

/**
 * 项内嵌块(08-31 真机报障:``` ```lua ``` 原样可见)。
 *
 * 病根是项内只装行内,非段落子块只好取源码原文当字面文字。这一组钉的是那条修法:
 * 项内逐子块走**同一张翻译表**,和引用块是同一个答案。
 */
describe('列表项里嵌块 —— 注册表复用,不再拍平成字面文本', () => {
  const itemsOf = (text: string): BlockModel[][] => {
    const list = one(text)
    if (list.kind !== 'list') throw new Error(`不是列表:${list.kind}`)
    return list.items.map((item) => item.blocks)
  }

  it('项含围栏 → [paragraph, code(lang=lua)],不再是一段 ``` 字面文本', () => {
    const [item] = itemsOf('- 看这段:\n\n  ```lua\n  print(1)\n  ```\n')
    expect(item).toEqual([
      { kind: 'paragraph', inline: [{ type: 'text', text: '看这段:' }] },
      { kind: 'code', lang: 'lua', source: 'print(1)', closed: true },
    ])
  })

  it('项含表 / 引用 / 分隔线,各按本来的块画', () => {
    expect(itemsOf('- 表:\n\n  | a |\n  |---|\n  | 1 |\n')[0]).toMatchObject([
      { kind: 'paragraph' },
      { kind: 'table' },
    ])
    expect(itemsOf('- 引:\n\n  > 一句\n')[0]).toMatchObject([
      { kind: 'paragraph' },
      { kind: 'quote', blocks: [{ kind: 'paragraph' }] },
    ])
    expect(itemsOf('- 线:\n\n  ---\n')[0]).toMatchObject([{ kind: 'paragraph' }, { kind: 'divider' }])
  })

  it('一项里连续两段 = 两个 paragraph 块(从前被 `\\n` 接成一棵行内树)', () => {
    expect(itemsOf('- 上一段\n\n  下一段\n')[0]).toEqual([
      { kind: 'paragraph', inline: [{ type: 'text', text: '上一段' }] },
      { kind: 'paragraph', inline: [{ type: 'text', text: '下一段' }] },
    ])
  })

  it('项内没闭合的围栏照旧是 closed:false —— 流式契约不需要为项内特判', () => {
    expect(itemsOf('- 看这段:\n\n  ```lua\n  print(1)\n')[0]).toMatchObject([
      { kind: 'paragraph' },
      { kind: 'code', lang: 'lua', closed: false },
    ])
  })
})

describe('分隔线 → divider 块(08-31 真机报障后进表:一条横线不是一段源码)', () => {
  it.each([['---'], ['***'], ['___']])('%s', (source) => {
    expect(one(source)).toEqual({ kind: 'divider' })
  })

  it('空行隔开的 `---` 是分隔线', () => {
    expect(blocks('一段话\n\n---\n\n另一段话\n').map((block) => block.kind)).toEqual([
      'paragraph',
      'divider',
      'paragraph',
    ])
  })

  /*
   * 紧贴上一段的 `---` **不是**分隔线,是 setext 二级标题的下划线 —— CommonMark
   * 如此规定,不是本仓的选择,也不是 bug。08-31 走查怀疑过这一条是「横线不出来」的
   * 真因,逐形取证后排除:真因是流式切点(见 incremental.test.ts 的病历)与 `<hr>`
   * 在 flex 列里被 UA 的 `margin-inline: auto` 压成零宽(见 divider.test.tsx)。
   * 这一形钉在这里,是为了下次再有人怀疑它时,答案已经写好了。
   */
  it('紧贴上一段的 `---` 是 setext 标题下划线,不是分隔线(markdown 语义,非 bug)', () => {
    expect(blocks('一段话\n---\n另一段话\n').map((block) =>
      block.kind === 'heading' ? `heading${block.level}` : block.kind,
    )).toEqual(['heading2', 'paragraph'])
    // `***` 没有 setext 语义,所以同一个位置它仍是分隔线 —— 两者的差别在语法,不在这里。
    expect(blocks('一段话\n***\n另一段话\n').map((block) => block.kind)).toEqual([
      'paragraph',
      'divider',
      'paragraph',
    ])
  })
})

describe('表外节点一律 source-fallback —— 原文永远可见', () => {
  it.each([
    ['HTML 块', '<div>x</div>'],
    ['脚注定义', '[^1]: 一条脚注'],
  ])('%s', (_name, source) => {
    const block = one(source)
    expect(block.kind).toBe('source-fallback')
    // reason 是机器口径的一个词(`md:<节点类型>`),不是界面文案。
    expect(block.kind === 'source-fallback' && block.reason.startsWith('md:')).toBe(true)
    expect(block.kind === 'source-fallback' && block.source).toContain(source.slice(0, 3))
  })
})

describe('围栏路由:语言即路由', () => {
  it('图种围栏闭合后进 figure(P3 起注册表里有渲染器,figKind 仍是原样的语言名)', () => {
    expect(one('```mermaid\ngraph TD\n```')).toEqual({
      kind: 'figure',
      figKind: 'mermaid',
      source: 'graph TD',
    })
  })

  it('图种围栏没闭合时按 code 显示,闭合那一刻才换装', () => {
    expect(routeFence('mermaid', 'graph TD', false)).toMatchObject({ kind: 'code', closed: false })
    expect(routeFence('mermaid', 'graph TD', true)).toMatchObject({ kind: 'figure' })
  })

  it('```diff 闭合后进 diff 一等块(P2 留账在 P3 结清:与工具产地同一个块)', () => {
    expect(one('```diff\n+a\n-b\n```')).toEqual({
      kind: 'diff',
      source: '+a\n-b',
      // 没有 @@ 头的碎片:一个隐式 hunk,起始行号缺席(编不出来就不编)。
      hunks: [{ lines: [{ kind: 'add', text: 'a' }, { kind: 'del', text: 'b' }] }],
      stat: { add: 1, del: 1 },
    })
  })

  it('```diff 没闭合时按 code 显示(半段 diff 的行号无从起算)', () => {
    expect(routeFence('diff', '+a', false)).toMatchObject({ kind: 'code', lang: 'diff', closed: false })
  })

  it('标了 diff 却不像 diff 的那段文字退回 code —— 降级,不报错', () => {
    expect(one('```diff\njust some prose\n```')).toEqual({
      kind: 'code',
      lang: 'diff',
      source: 'just some prose',
      closed: true,
    })
  })

  it('图种表认小写原名,别的语言一律 code', () => {
    expect(isFigureLang('mermaid')).toBe(true)
    expect(isFigureLang('plantuml')).toBe(true)
    expect(isFigureLang('ts')).toBe(false)
    expect(isFigureLang(null)).toBe(false)
  })
})

/**
 * 图(正本 `apps/desktop-react/docs/markdown-image-2026-09.md` §1)。
 *
 * 这一组守的是**那一处提升判据**:mdast 里 image 永远是行内节点,「独占一段的图是
 * 物件、夹在字里的图是行内词」只有 `translateParagraph` 一个落点。多一处判就会分叉
 * 成两种真相 —— 与 `closed` 只从源文本看是同一条纪律。
 */
describe('图:独占一段提升成块,其余留在段落里', () => {
  it('独占一段 → image 块,三格原样(alt / title / 地址一个字节不改)', () => {
    expect(one('![一张图](a.png "题")')).toEqual({
      kind: 'image',
      ref: { kind: 'url', url: 'a.png' },
      alt: '一张图',
      title: '题',
    })
  })

  it('**地址不在翻译层解码** —— `%20` 原样留着,解不解得开是资产层的事', () => {
    expect(one('![](91%20Attachments/x.png)')).toEqual({
      kind: 'image',
      ref: { kind: 'url', url: '91%20Attachments/x.png' },
      alt: '',
      title: undefined,
    })
  })

  it('图前后只有空白也照样是块(空白不算「这一段还有别的东西」)', () => {
    // 行首行尾的空格由 CommonMark 自己吃掉,**真能造出空白文字节点**的是字符引用:
    // mdast 上是 [text ' ', image, text ' '] —— 这一条量的就是那处过滤。
    expect(one('&#32;![a](x.png)&#32;')).toMatchObject({ kind: 'image' })
    expect(one('  ![a](x.png)  ')).toMatchObject({ kind: 'image' })
  })

  it('图后面跟着一个反斜杠就不是「只有一张图」了 —— 退回段落', () => {
    expect(one('![a](x.png)\\\n').kind).toBe('paragraph')
  })

  it('图夹在字里 → 还是段落,图是其中一个行内节点', () => {
    expect(one('看这个 ![a](x.png) 好看吧')).toEqual({
      kind: 'paragraph',
      inline: [
        { type: 'text', text: '看这个 ' },
        { type: 'image', ref: { kind: 'url', url: 'x.png' }, alt: 'a', title: undefined },
        { type: 'text', text: ' 好看吧' },
      ],
    })
  })

  it('两张图一段 → 段落装两个行内节点(它们是并排的两件东西,提升只能丢掉一张)', () => {
    const block = one('![a](1.png) ![b](2.png)')
    expect(block.kind).toBe('paragraph')
    expect(block.kind === 'paragraph' && block.inline.filter((n) => n.type === 'image')).toHaveLength(2)
  })

  it('引用式 `![alt][id]` 仍走 default 支原文可见 —— 它没被翻译成 image', () => {
    const block = one('![a][ref]\n\n[ref]: x.png')
    expect(block).toEqual({
      kind: 'paragraph',
      inline: [{ type: 'text', text: '![a][ref]' }],
    })
  })

  it('inlineText 对行内图返回 alt(复制正文拿到替代文字,与 GitHub 同)', () => {
    const block = one('前 ![替代文字](x.png) 后')
    expect(block.kind === 'paragraph' && inlineText(block.inline)).toBe('前 替代文字 后')
  })
})

/**
 * **链接指向一张图**(2026-11-27):`[系统架构图](assets/x.png)` 与 `![](x.png)`
 * 同一条归宿 —— 直接画图,不是一枚点开才有图的链接。判据只看扩展名。
 */
describe('链接指向一张图:直接画成图', () => {
  it('独占一段 → image 块,链接文字进 alt', () => {
    expect(one('[系统架构图](assets/diagrams/system-architecture.png)')).toEqual({
      kind: 'image',
      ref: { kind: 'url', url: 'assets/diagrams/system-architecture.png' },
      alt: '系统架构图',
    })
  })

  it('夹在一句话里 → 段落里的行内图', () => {
    expect(one('看 [这张](a.png) 图')).toEqual({
      kind: 'paragraph',
      inline: [
        { type: 'text', text: '看 ' },
        { type: 'image', ref: { kind: 'url', url: 'a.png' }, alt: '这张' },
        { type: 'text', text: ' 图' },
      ],
    })
  })

  it('query / hash 不影响判扩展名', () => {
    expect(one('[图](shot.png?v=1#top)')).toMatchObject({ kind: 'image', ref: { kind: 'url', url: 'shot.png?v=1#top' } })
  })

  it('指向的不是图(文档 / 没有扩展名的图床)→ 仍是链接', () => {
    expect(one('[说明](docs/a.md)')).toMatchObject({ kind: 'paragraph', inline: [{ type: 'link' }] })
    expect(one('[徽章](https://img.example.com/badge/abc)')).toMatchObject({
      kind: 'paragraph',
      inline: [{ type: 'link' }],
    })
  })
})

/**
 * Obsidian 嵌入 `![[x.png]]`(2026-11-26)。
 *
 * 它从 **mdast 的一段文字**变成图:micromark 不认这条语法,切开那一步在 `to-inline`,
 * 提升那一步仍在 `translateParagraph`(与 `![](…)` 同一处判据)。三条:独占一段
 * 成块、夹在字里是行内图、认不出的原文可见。
 */
describe('Obsidian 嵌入:独占一段提升成块', () => {
  it('独占一段 → image 块,ref 是**名字**不是地址', () => {
    expect(one('![[attachments/执行.png]]')).toEqual({
      kind: 'image',
      ref: { kind: 'embed', target: 'attachments/执行.png' },
      alt: '',
    })
  })

  it('尾段(`|300`)进 alt,源码重组时逐字还回去', () => {
    expect(one('![[执行.png|300]]')).toMatchObject({ kind: 'image', ref: { kind: 'embed', target: '执行.png' }, alt: '300' })
  })

  it('夹在字里 → 段落,嵌入是其中一个行内图', () => {
    expect(one('图片![[a.png]]在此')).toEqual({
      kind: 'paragraph',
      inline: [
        { type: 'text', text: '图片' },
        { type: 'image', ref: { kind: 'embed', target: 'a.png' }, alt: '' },
        { type: 'text', text: '在此' },
      ],
    })
  })

  it('嵌一篇笔记 / 非图片扩展名 → 原样留在段落里(认不出就不吞)', () => {
    expect(one('![[某篇笔记]]')).toEqual({ kind: 'paragraph', inline: [{ type: 'text', text: '![[某篇笔记]]' }] })
    expect(one('![[a.pdf]]')).toEqual({ kind: 'paragraph', inline: [{ type: 'text', text: '![[a.pdf]]' }] })
  })

  it('行内码里的 `![[…]]` 不认 —— 它由解析器切成 code 节点,轮不到按字切', () => {
    expect(one('`![[a.png]]`')).toEqual({ kind: 'paragraph', inline: [{ type: 'code', text: '![[a.png]]' }] })
  })

  it('两条嵌入并排 → 不提升(与两张图一段同一条理由)', () => {
    const block = one('![[a.png]] ![[b.png]]')
    expect(block.kind).toBe('paragraph')
    expect(block.kind === 'paragraph' && block.inline.filter((n) => n.type === 'image')).toHaveLength(2)
  })
})

/**
 * frontmatter → properties 块(2026-11-26)。
 *
 * 判据有三条,对应三件不同的事:
 *  ① 认出来的头变成**一块属性表**,顺序与类型都是 YAML 说的;
 *  ② 正文块的偏移带上切点 —— 身份号按偏移派生,偏移错了流式与冷载会对不上;
 *  ③ 认不出 / 读不懂时不许吞:未闭合交回 CommonMark,YAML 坏了落 source-fallback。
 */
describe('frontmatter:文档头 → properties 块', () => {
  const doc = '---\ntitle: 标题\ndraft: true\ncount: 3\ntags:\n  - a\n  - b\n---\n\n正文'

  it('闭合的头翻成属性表,值按类型分档,正文从切点起算偏移', () => {
    const parsed = parseMarkdown(doc)
    expect(parsed[0].block).toEqual({
      kind: 'properties',
      source: doc.slice(0, doc.indexOf('\n\n正文') + 1),
      entries: [
        { key: 'title', value: { type: 'text', text: '标题' } },
        { key: 'draft', value: { type: 'boolean', value: true } },
        { key: 'count', value: { type: 'number', text: '3' } },
        { key: 'tags', value: { type: 'list', items: ['a', 'b'] } },
      ],
    })
    expect(parsed[0].offset).toBe(0)
    expect(parsed[1].block.kind).toBe('paragraph')
    expect(parsed[1].offset).toBe(doc.indexOf('正文'))
  })

  it('空 frontmatter 是合法的空属性表,不是没有 frontmatter', () => {
    expect(parseMarkdown('---\n---\n\n正文')[0].block).toMatchObject({ kind: 'properties', entries: [] })
  })

  it('CRLF 也认:第一行与收尾行的 `\\r` 不参与判据', () => {
    const crlf = '---\r\ntitle: x\r\n---\r\n\r\n正文'
    const parsed = parseMarkdown(crlf)
    expect(parsed[0].block).toMatchObject({ kind: 'properties', entries: [{ key: 'title' }] })
    expect(parsed[1].offset).toBe(crlf.indexOf('正文'))
  })

  it('没闭合的头不归 properties —— CommonMark 照旧把它画成分隔线 + 段落', () => {
    const parsed = parseMarkdown('---\ntitle: x')
    expect(parsed.map((entry) => entry.block.kind)).toEqual(['divider', 'paragraph'])
  })

  it('YAML 顶成标量 / 语法坏了 → source-fallback,原文可见', () => {
    const scalar = '---\nhello\n---\n\n正文'
    const broken = '---\nfoo: [\n---\n\n正文'
    for (const text of [scalar, broken]) {
      const [head] = parseMarkdown(text)
      expect(head.block).toEqual({
        kind: 'source-fallback',
        reason: 'md:yaml',
        source: text.slice(0, text.indexOf('\n\n正文') + 1),
      })
    }
  })

  it('正文中间再出现 `---` 不会变成属性表(它只在文档第一个字符有意义)', () => {
    const parsed = parseMarkdown('第一段\n\n---\n\ntitle: x\n\n---')
    expect(parsed.map((entry) => entry.block.kind)).toEqual(['paragraph', 'divider', 'paragraph', 'divider'])
  })
})
