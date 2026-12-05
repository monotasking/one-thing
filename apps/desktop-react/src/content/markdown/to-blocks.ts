import { scanRefTags } from '@shared/references/ref-tag'
import type { BlockContent, Code, List, ListItem, Paragraph, PhrasingContent, RootContent, Table } from 'mdast'
/*
 * 从扩展包取节点型(而不是从 'mdast' 里 Extract):这两个型是 `mdast-util-math` 用
 * 模块增强**补进** mdast 的,显式引一次既说清了这条依赖,也保证增强在本文件的类型
 * 图里一定在场 —— 不引的话它是否可见取决于程序里别处有没有引,那是运气不是契约。
 * `Math` 与全局的 `Math` 重名,所以换个名字。
 */
import type { Math as MathFlow } from 'mdast-util-math'
import type { BlockModel, ListItemModel } from '../model/blocks'
import { inlineText, type InlineNode } from '../model/inline'
import { routeFence } from './fence'
import { toInline } from './to-inline'
import { splitWikiEmbeds, type WikiEmbedPiece } from './wiki-embed'
import { imageRefOfHref } from './image-target'

/**
 * **mdast → BlockModel**(§3.2 的翻译表,块那一半)。
 *
 * ── AST 不外泄 ────────────────────────────────────────────────────────
 * 这个文件是 mdast 在本仓的**唯一**出口:上游拿到的永远是 §1 那份块词汇,谁都不
 * 认识 `mdast` 这个词。换解析器 = 换这一个文件(加它旁边的 parse.ts),块渲染器、
 * 装配管线、ChatStream 一行不动。
 *
 * ── 翻译表之外一律 source-fallback ────────────────────────────────────
 * 表里有的:paragraph / heading(1-3)/ list / code / table(GFM)/ blockquote /
 * thematicBreak,外加一处**提升**:独占一段的 image 从行内升成 `image` 块(§1)。
 * 表里没有的(html 块、脚注定义、将来的新语法)统统落 `source-fallback`,原文
 * 可见 —— 这不是兜底的客气话,是全系统的失败语义(§3.1)。于是「解析器认出了
 * 一个我们还没画法的东西」永远不会变成一段白屏。
 *
 * frontmatter 不在这一张表里:它不是 mdast 节点,识别发生在进 mdast 之前
 * (`frontmatter.ts`),切出来的正文挂着偏移基数交回这里。
 */

/** 一个块 + 它在源文本里的起始偏移。偏移是 key 的产地(§6),所以随块一起出厂。 */
export interface ParsedBlock {
  block: BlockModel
  /** 源偏移(mdast `position.start.offset`)。 */
  offset: number
  /** 源结束偏移 —— 增量解析拿它判「这一块是不是贴着活尾巴」。 */
  end: number
}

export function mdastToBlocks(
  nodes: readonly RootContent[],
  source: string,
  /**
   * 源偏移的基数:mdast 给的位置永远是**它拿到的这段文本**里的位置。
   * frontmatter 被切走之后,正文是源文本的一个后缀,位置要整体加上切点;
   * 没有 frontmatter 时是 0,与从前逐字相同。
   */
  offsetBase = 0,
): ParsedBlock[] {
  const out: ParsedBlock[] = []
  for (const node of nodes) {
    const offset = (node.position?.start.offset ?? 0) + offsetBase
    const end = (node.position?.end.offset ?? source.length) + offsetBase
    out.push({ block: translate(node, source), offset, end })
  }
  return out
}

function translate(node: RootContent, source: string): BlockModel {
  switch (node.type) {
    case 'paragraph':
      return translateParagraph(node, source)

    case 'heading':
      // 更深的标题**钳到 3**,不落兜底:`####` 在聊天里是常见写法,把它显示成源码
      // 反而是坏事。聊天纸面只有三级字号阶梯(§UI),第四级没有可画的形状,
      // 所以它和第三级同形 —— 信息(这是个标题)保住了,层级的细分丢了,记在这里。
      return {
        kind: 'heading',
        level: node.depth <= 1 ? 1 : node.depth === 2 ? 2 : 3,
        inline: toInline(node.children, source),
      }

    case 'code':
      return translateCode(node, source)

    case 'math':
      return translateMath(node, source)

    case 'list':
      return translateList(node, source)

    case 'table':
      return translateTable(node, source)

    case 'blockquote':
      return { kind: 'quote', blocks: mdastToBlocks(node.children, source).map((entry) => entry.block) }

    case 'thematicBreak':
      // `---` / `***`:一条横线不是一段源码(08-31 真机报障:它曾落 fallback,
      // 被画成带「复制源码」檐的代码块)。零参数块,画法在 kinds/divider。
      return { kind: 'divider' }

    case 'html':
      // 整段只由 `<ref/>` 与空白组成的那一种,翻成一段话(判词在下面);
      // 别的 html 块照旧落 source-fallback(总纪律一个字没动)。
      return translateRefTagBlock(node.value) ?? fallback(node, source, `md:${node.type}`)

    default:
      return fallback(node, source, `md:${node.type}`)
  }
}

/**
 * **一行里只有一条 `<ref/>` 时,它是 html 块**(B2,正本 §2.5)。
 *
 * CommonMark 的 HTML 块第 7 型:一行上只有一个完整标签就开一个 html 块 ——
 * 于是助手写「这里」再换行写一条标签,那条标签落的是 `source-fallback`
 * (带「复制源码」檐的一段源码),而人要的是一枚 chip。
 *
 * 判据是**整段只由标签与空白组成**:一段真的 HTML(`<div>…`)里恰好夹着一条
 * `<ref/>` 时,它仍旧是一段 HTML,照旧原文可见 —— 那是总纪律,不是这里的例外。
 * 认不出就答 `undefined`,调用方落 fallback。
 *
 * **块身份键取 `paragraph`**(`${源偏移}:${kind}`):流式途中它不该先是别的型再
 * 变成这个型 —— 有了扣尾(`content/assemble/markdown.ts`),半截标签根本不进
 * 解析器,所以「先 fallback 后 paragraph」那一次翻转结构上不会发生
 * (单测钉在 `__tests__/ref-tag.test.ts`)。
 *
 * 标签之间的空白**原样留着**(它们是两条标签之间那个换行):段落是
 * `white-space: pre-wrap` 画的,留着就是作者写的那个样子。
 */
function translateRefTagBlock(value: string): BlockModel | undefined {
  const hits = scanRefTags(value)
  if (hits.length === 0) return undefined

  const inline: InlineNode[] = []
  let cursor = 0
  for (const hit of hits) {
    const between = value.slice(cursor, hit.start)
    // 标签之外只许有空白 —— 有别的字就说明这是一段真的 HTML,不是一排引用。
    if (between.trim() !== '') return undefined
    if (between && inline.length > 0) inline.push({ type: 'text', text: between })
    inline.push({ type: 'ref', tag: hit.tag })
    cursor = hit.end
  }
  if (value.slice(cursor).trim() !== '') return undefined

  return { kind: 'paragraph', inline }
}

/**
 * 段落 —— 外加**三处提升**:「独占一段的图」、「独占一段的块公式」(正本 §1、§3),
 * 以及 11-26 的「独占一段的 Obsidian 嵌入」(`![[x.png]]`,它是文字节点,由
 * `wiki-embed.ts` 切开之后再判)。
 *
 * mdast 里 image 永远是行内节点(phrasing),所以「一张图是一件东西」这句话在翻译
 * 表里只有一个落点:**这一段除了一张图之外只剩空白**。判据落在这一处,别处一个字
 * 都不判 —— 两处判会分叉成两种真相(与 `closed` 只从源文本看同一条纪律)。
 *
 * 判据里「只剩空白」用的是**源节点**而不是翻译后的行内树:翻译会把相邻文字并格
 * (`push`),`![a](x) ` 与 ` ![a](x)` 并出来的形状不一样,按结果判就会时灵时不灵。
 *
 * 三种不提升,各有各的理由:两张图一段(它们是并排的两件东西,提升成一个块只能
 * 丢掉一张)、图夹着字(那一句话的一部分)、`imageReference`(它根本没被翻译成
 * image 节点,仍是原文文字)。这三种都留在段落里,由行内芯片说清「这里有一张图」。
 *
 * ── 公式那一处,判的是**定界符**而不是节点型 ──────────────────────────────
 * `$$x$$` 与 `\[x\]` 写在一行里时,micromark 把它们认成**行内**公式(math flow 要求
 * 收尾在另一行),可作者写下两个 `$` 的意思就是「这是独占一行的公式」。所以判据是
 * 「这一段只剩一个行内公式,**而且它的定界符是块那一档**」—— 单 `$` 与 `\(` 不提升,
 * 它们说的是「夹在字里」。定界符从**原文**读(归一等长,下标一一对应),与「按源
 * 节点判而不是按翻译结果判」是同一条纪律。
 */
function translateParagraph(node: Paragraph, source: string): BlockModel {
  const meat = node.children.filter((child) => !isBlankText(child))
  const only = meat.length === 1 ? meat[0] : undefined
  if (only?.type === 'image') {
    return {
      kind: 'image',
      ref: { kind: 'url', url: only.url },
      alt: only.alt ?? '',
      title: only.title ?? undefined,
    }
  }
  /*
   * **独占一段的「指向一张图的链接」**(2026-11-27):`[系统架构图](assets/x.png)`
   * 与 `![](x.png)` 同一条归宿 —— 用户要看见图,不是一枚点开才有图的链接。
   * 链接文字进 alt。
   */
  if (only?.type === 'link') {
    const ref = imageRefOfHref(only.url)
    if (ref) return { kind: 'image', ref, alt: inlineText(toInline(only.children, source)) }
  }
  /*
   * **独占一段的 Obsidian 嵌入**(2026-11-26):mdast 里它是一段文字,`![[x.png]]`
   * 在 `to-inline` 那一层才被切成行内图。判据与上面那张图逐字同一条 —— 这一段除
   * 它之外只剩空白。判据落在**切完之后**而不是切之前,是因为「一段里只有一条嵌入」
   * 只有按字切过才看得出来。
   */
  if (only?.type === 'text') {
    const embed = onlyWikiEmbed(only.value)
    if (embed) {
      return { kind: 'image', ref: { kind: 'embed', target: embed.target }, alt: embed.tail ?? '' }
    }
  }
  if (only?.type === 'inlineMath' && isDisplayDelimiter(source, only.position?.start.offset)) {
    // 写成一行的块公式在源文本里已经首尾俱全 —— 它没有「还在流」的中间态可言。
    return { kind: 'math', source: only.value, closed: true }
  }
  return { kind: 'paragraph', inline: toInline(node.children, source) }
}

/**
 * 一段文字里**只有**一条嵌入(其余全是空白)时把那条交出来,否则 undefined。
 * 两张嵌入并排、嵌入夹着字,都不提升 —— 理由与「两张图一段」那一条逐字相同。
 */
function onlyWikiEmbed(value: string): Extract<WikiEmbedPiece, { type: 'embed' }> | undefined {
  const pieces = splitWikiEmbeds(value).filter((piece) => piece.type === 'embed' || piece.text.trim() !== '')
  const only = pieces.length === 1 ? pieces[0] : undefined
  return only?.type === 'embed' ? only : undefined
}

/** 这个行内公式的定界符是块那一档(`$$` / `\[`)吗。 */
function isDisplayDelimiter(source: string, start: number | undefined): boolean {
  if (start === undefined) return false
  const head = source.slice(start, start + 2)
  return head === '$$' || head === '\\['
}

/** 只有空白的文字节点 —— 图前图后的换行与空格,它们不算「这一段还有别的东西」。 */
function isBlankText(node: PhrasingContent): boolean {
  return node.type === 'text' && node.value.trim() === ''
}

/**
 * 围栏。
 *
 * `closed` 只能从**源文本**看出来:micromark 对一个没闭合的围栏一样产出 code 节点
 * (它在 EOF 处闭合),AST 上分不出「作者写完了」和「还在流」。所以这里读回源码的
 * 最后一行:是不是一行光秃秃的 ``` / ~~~。这是流式契约(§6)唯一的判据。
 */
function translateCode(node: Code, source: string): BlockModel {
  const start = node.position?.start.offset ?? 0
  const end = node.position?.end.offset ?? source.length
  const raw = source.slice(start, end)
  const indented = !/^\s{0,3}(`{3,}|~{3,})/.test(raw)
  // 缩进代码块(四个空格)没有围栏,它由「下一行不再缩进」结束 —— 天然是闭合的。
  const closed = indented || CLOSING_FENCE.test(raw)
  return routeFence(node.lang ?? null, node.value, closed)
}

/** 最后一行是不是收尾围栏(允许 0-3 空格缩进,后面只许空白)。 */
const CLOSING_FENCE = /\n\s{0,3}(`{3,}|~{3,})[ \t]*$/

/**
 * 块公式。`closed` 的判据与 `translateCode` 逐字同一条:**只从源文本看**。
 *
 * micromark 对一个没收尾的 `$$` 一样产出 math 节点(它在 EOF 处闭合),AST 上分不出
 * 「作者写完了」和「还在流」。所以这里读回源码的最后一行:是不是一行光秃秃的 `$$`
 * 或 `\]`。两形都认,是因为翻译表吃的是**原文**(归一只喂给了解析器),而原文里
 * 那一行可能仍然是 `\]`。
 *
 * 行首允许 `>` 与空白:公式块常长在引用与列表项里,而 `> ` 是容器的记号、不是公式的
 * 内容。(代码块那一条今天还没放宽,所以引用里的围栏代码仍会被读成未闭合 —— 那是
 * 存量行为,这一批只搬自己这一格,不顺手改它。)
 */
function translateMath(node: MathFlow, source: string): BlockModel {
  const start = node.position?.start.offset ?? 0
  const end = node.position?.end.offset ?? source.length
  const raw = source.slice(start, end)
  return { kind: 'math', source: node.value, closed: CLOSING_MATH.test(raw) }
}

/** 最后一行是不是收尾的 `$$` / `\]`(前面允许容器记号与空白,后面只许空白)。 */
const CLOSING_MATH = /\n[ \t>]*(\$\$+|\\\])[ \t]*$/

/**
 * 列表。
 *
 * ── 一项是一串块(08-31 真机报障后改的)──────────────────────────────
 * 从前一项是**一行行内树**,于是项里的非段落内容(围栏、表、引用)只能取源码原文
 * 当一行字塞进去 —— 用户看见的就是 ``` ```lua ``` 原样摊在列表项里。现在项内逐子块
 * 走 `translate`:围栏还是 code 块,表还是 table 块,引用还是 quote 块。谁来画由
 * **同一张注册表**说了算(铁律 1:嵌套 = 注册表复用),和引用块走的是同一条路。
 *
 * 连带的一处诚实变化:一项里连续两段字从前被 `\n` 接成一棵行内树(看起来是一项里
 * 的软换行),现在是**两个 paragraph 块** —— 源文本里它们本来就是两段。
 *
 * ── 子列表是项内的一个 `list` 块(2026-11-26,用户拍 A)────────────────
 * 从前子列表被**拍平**:子项提升成同一张列表的后续项、按 `depth` 缩进。两处会走样 ——
 * 子列表之后的本项内容被抬到子项之前(顺序错),子项的记号类型与编号也被父列表吞掉
 * (`1. a / - a1 / 2. b` 在屏幕上变成 1./2./3.)。现在子列表按翻译表本身翻译成
 * `list` 块,留在 `item.blocks` 的原位:顺序、记号、起点、层级全由源文本说话,
 * 谁来画仍由同一张注册表说了算(铁律 1)。代价是屏幕上真的出现 `<ul>` 套 `<ul>`
 * —— 那条「拍平、不出现嵌套列表」的旧裁定由此翻掉。
 */
function translateList(node: List, source: string): BlockModel {
  return {
    kind: 'list',
    ordered: node.ordered === true,
    items: node.children.map((child) => translateListItem(child, source)),
  }
}

function translateListItem(item: ListItem, source: string): ListItemModel {
  return {
    // 项内一律走翻译表本身 —— 包括子列表与「表里没有的落 source-fallback」这条总纪律。
    // 项里没有第二套规则,也就没有第二处会跟主表分叉的地方。
    blocks: item.children.map((child) => translate(child, source)),
    // GFM 任务项:mdast 的 `checked` 是 true / false / null(null = 不是任务项)。
    checked: typeof item.checked === 'boolean' ? item.checked : null,
  }
}

/**
 * GFM 表。
 *
 * 第一行是表头,其余是数据行。`align` 不进模型:六轮定稿说数字列右对齐、其余左对齐,
 * 判据是**列里装的是什么**(渲染层现算),不是作者在分隔行里写没写冒号 —— 后者在
 * 真实的模型输出里几乎永远是默认值,拿它当真相会让表格十次有九次不对齐。
 */
function translateTable(node: Table, source: string): BlockModel {
  const rows = node.children.map((row) => row.children.map((cell) => toInline(cell.children, source)))
  const [head = [], ...body] = rows
  return { kind: 'table', head, rows: body }
}

/** 翻译表之外的块:原文照抄,注明是哪一类节点没画法。 */
function fallback(node: RootContent, source: string, reason: string): BlockModel {
  return { kind: 'source-fallback', reason, source: rawBlockText(node, source) }
}

function rawBlockText(node: BlockContent | RootContent, source: string): string {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (typeof start === 'number' && typeof end === 'number') return source.slice(start, end)
  return 'value' in node && typeof node.value === 'string' ? node.value : ''
}
