import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfmStrikethroughCjkFriendly } from 'micromark-extension-cjk-friendly-gfm-strikethrough'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-math'
import { readFrontmatter } from './frontmatter'
import { normalizeMathDelimiters } from './math-delimiters'
import { mdastToBlocks, type ParsedBlock } from './to-blocks'

/**
 * **一段 markdown → 一串块**(§3.2)。
 *
 * micromark/mdast,加 GFM(表格 / 删除线 / 自动链接 / 任务列表)与数学(`$…$` 行内、
 * `$$…$$` 块)。选它不是因为它流行:它的 AST 有**逐节点的源偏移**,而源偏移是流式
 * 那半边的地基(key 由它派生,增量的切点由它验证)。换一个不给位置的解析器,§6
 * 整节就没法成立。
 *
 * 扩展只在这一处组装:`extensions`(词法)与 `mdastExtensions`(建树)两份是 unified
 * 家族的既定形状,加一种语法就是这两个数组各加一格。
 *
 * ── 单 `$` 行内**开着**,判据在翻译表里 ────────────────────────────────────
 * `singleDollarTextMath` 是扩展的缺省(true),这里不关它:真实语料里 `$x$` 比
 * `$$x$$` 常见得多。代价是「花了 $5 和 $10」也会被词法认成一段公式 —— 那不在这里
 * 治,治在 `to-inline.ts` 的 pandoc 判据里(内容首尾非空白、闭合后一位不是数字),
 * 不过判据的就原文照抄成文字。**词法认得宽,翻译表判得严**,两层分工。
 *
 * ── 喂的是归一文本,翻的是原文 ────────────────────────────────────────────
 * `\(…\)` / `\[…\]` 这四个 TeX 定界符扩展不认,所以先经 `normalizeMathDelimiters`
 * **等长**换成 `$$`。等长意味着两份文本的每一个下标一一对应,于是:解析器看见的是
 * 它认得的语法,而 `mdastToBlocks` 拿到的 `source` 仍是**作者写的原文** —— 一切按
 * 偏移回读源码的地方(降级、「查看源码」、行内兜底)吐出来的还是那几个字节。
 */

/**
 * ── 行内记号按中文的规矩认,不按 CommonMark 的 ─────────────────────────────
 * `cjkFriendlyExtension()` / `gfmStrikethroughCjkFriendly()` 这两格是**一条明知
 * 故犯的判词**:同一段文字在这里粗、复制到 GitHub 上不粗。
 *
 * 病在 CommonMark 判「这个 `**` 能不能收尾」的那条 right-flanking 规矩:左边是标点
 * 时,右边必须是空白或标点。中文里 `**…吗？**为什么` 的收尾 `**` 左边是全角问号
 * (Unicode Po)、右边是汉字 —— 两头都不满足,于是整段塌回字面量,用户看见的是一行
 * 带星号的原文。这不是这个壳独有的,GitHub / VS Code 预览同样塌;但这个壳里的字
 * **是模型现写的**,没有人在中间校对,所以规范的这一条在这里守不住任何东西。
 * 判据:`，。？！：；、）》」` 这类中文标点收尾、后面紧跟一个汉字。
 *
 * 两格各管一种记号(`**` / `*` 与 `~~`),都只改「一个记号算不算贴边」的分类,
 * 建出来的还是 mdast 自己那几种 `strong` / `emphasis` / `delete` 节点 —— 所以
 * `MDAST_EXTENSIONS` 不必跟着加,下游一个字不用知道。
 *
 * **顺序有约束**:`gfmStrikethroughCjkFriendly()` 必须排在 `gfm()` 之后,否则它盖不住
 * gfm 自己那份删除线构造,静默失效(上游 README 的 IMPORTANT)。
 */
const EXTENSIONS = [gfm(), math(), cjkFriendlyExtension(), gfmStrikethroughCjkFriendly()]
const MDAST_EXTENSIONS = [gfmFromMarkdown(), mathFromMarkdown()]

/**
 * 原样交出一棵带源偏移的 mdast(同一套扩展)。待办编辑器按它切行内记号
 * (`content/editing/inline-tokens.ts`)—— 编辑时认成粗体的,与消息里认成粗体的是同一份判断。
 *
 * 这里同样喂归一文本:编辑器按偏移切的是**原文**,而归一等长,所以两边对得上。
 * 公式节点(`math` / `inlineMath`)在编辑器里没有画法,走它的默认支当普通文字 ——
 * 编辑一条待办时看见的是 `$x^2$` 这几个字符,不是一个排好版的公式。
 */
export function parseMarkdownTree(text: string) {
  return fromMarkdown(normalizeMathDelimiters(text), {
    extensions: EXTENSIONS,
    mdastExtensions: MDAST_EXTENSIONS,
  })
}

export function parseMarkdown(text: string): ParsedBlock[] {
  if (!text) return []
  /*
   * ── frontmatter 先切走,正文照旧 ──────────────────────────────────────
   * 它不是 markdown 语法(CommonMark 会把开头那三行读成「分隔线 + setext 标题」),
   * 所以判断放在进 mdast 之前;切不走就一个字不改地交给下面那条老路。
   * 正文块的源偏移要加上切点(身份号按源偏移派生),而正文自己那份 source 仍是
   * 原文的非归一文本 —— 偏移回读与从前逐字同义。
   */
  const head = readFrontmatter(text)
  const body = head ? text.slice(head.end) : text
  const tree = fromMarkdown(normalizeMathDelimiters(body), {
    extensions: EXTENSIONS,
    mdastExtensions: MDAST_EXTENSIONS,
  })
  const blocks = mdastToBlocks(tree.children, body, head?.end ?? 0)
  return head ? [{ block: head.block, offset: 0, end: head.end }, ...blocks] : blocks
}

export type { ParsedBlock }
