/**
 * Obsidian 的嵌入语法 `![[x.png]]`(2026-11-26)。
 *
 * ── 为什么在这里切,而不是进 micromark ────────────────────────────────
 * `![[…]]` 不是 CommonMark,micromark 把它当**一段普通文字**。给它写一条语法扩展
 * 要同时改词法与建树两半,而壳需要的只是「把这一段字里的嵌入认出来」—— 文字节点
 * 就在翻译表手边,切一刀的代价小得多,也不动解析器(换解析器时这个文件跟着走)。
 *
 * ── 只认**图**的嵌入 ──────────────────────────────────────────────────
 * `![[某篇笔记]]` 也是合法的 Obsidian 嵌入(嵌入一篇笔记的正文)。壳今天没有
 * 「把另一份文档嵌进来」这个画法,而认下来再画不出来比原文可见更糟(§3.1 那条
 * 总纪律)。所以判据是**扩展名是图片**:不认识的照旧是文字,一个字都不吞。
 *
 * `![[x.png|300]]` 的尾段原样留着(`alt` 那一格):它是 Obsidian 的「宽度 / 别名」,
 * 两个意思只差一个「长得像不像数字」,而那是**显示**的事 —— 解析这一层不替它判,
 * 源码重组才能逐字还回去。
 */

import { isImageTarget } from './image-target'

/** 一段文字切出来的东西:普通文字,或一枚嵌入。 */
export type WikiEmbedPiece =
  | { type: 'text'; text: string }
  | { type: 'embed'; target: string; tail?: string }

/** 这一条 `![[…]]` 里包的是不是一张图(带目录的也认;扩展名表在 `image-target.ts`)。 */
export function isImageEmbedTarget(target: string): boolean {
  return isImageTarget(target)
}

/**
 * 把一段文字切成「文字 / 嵌入」。**认不出的原样留在文字里** —— 调用方拿到的
 * 几段拼起来逐字等于输入(与 `to-inline` 那条「不吞字」的总纪律同一条)。
 */
export function splitWikiEmbeds(value: string): WikiEmbedPiece[] {
  if (!value.includes('![[')) return [{ type: 'text', text: value }]
  const out: WikiEmbedPiece[] = []
  let cursor = 0
  // 每条调用自己一只正则:模块级那只带 `lastIndex`,是没人退役的可变状态。
  const embed = /!\[\[([^\]\n]*)\]\]/g
  for (let match = embed.exec(value); match !== null; match = embed.exec(value)) {
    const [whole, inner = ''] = match
    const bar = inner.indexOf('|')
    const rawTarget = (bar === -1 ? inner : inner.slice(0, bar)).trim()
    const tail = bar === -1 ? '' : inner.slice(bar + 1).trim()
    // `#heading` 是「嵌入这篇笔记的某一节」,与图无关;剥掉再判扩展名。
    const target = rawTarget.split('#')[0]?.trim() ?? ''
    if (!target || !isImageEmbedTarget(target)) continue
    if (match.index > cursor) out.push({ type: 'text', text: value.slice(cursor, match.index) })
    out.push({ type: 'embed', target, ...(tail ? { tail } : {}) })
    cursor = match.index + whole.length
  }
  if (cursor === 0) return [{ type: 'text', text: value }]
  if (cursor < value.length) out.push({ type: 'text', text: value.slice(cursor) })
  return out
}
