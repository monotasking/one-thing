import { parse as parseYaml } from 'yaml'
import type { BlockModel, PropertyEntry, PropertyValue } from '../model/blocks'

/**
 * **文档开头的 YAML frontmatter → properties 块**(2026-11-26)。
 *
 * ── 为什么在进 mdast 之前认,而不是加一个语法扩展 ──────────────────────
 * frontmatter 只可能长在**文档的第一个字符**:它不是 markdown 的语法,而是
 * 「这段文件的开头是 YAML」的约定。把它做成语法扩展(extension + mdast node)
 * 会让它进入每一次全量解析的语法图 —— 包括流式解码器**已经进入正文之后**的
 * 每一帧,而那条路上 frontmatter 早就过去了。放在这里是一支有明确出入口的
 * 前置判断:认出来就把头切掉、正文从切点起照常解析;认不出来(没闭合 / 不是
 * 映射 / YAML 坏了)就原样交给 markdown,一个字都不改。
 *
 * ── 只有**闭合**才算 ────────────────────────────────────────────────────
 * 流式期间 `---` 可能只是一个分隔线的起手,后面还没有收尾。未闭合的 frontmatter
 * 不是「正在长的属性表」:YAML 在收尾之前根本不是一个可解析的文档。所以判据
 * 是「第一行是 `---` **且**后面某一行是收尾的 `---` / `...`」;没有收尾就返回
 * `undefined`,交给 CommonMark 按它自己的规矩画(通常是分隔线 + 段落/标题)。
 *
 * ── 解析失败落到 source-fallback ────────────────────────────────────────
 * 闭合了但 YAML 不是映射(比如整段只有一个标量)或语法坏了:不是「没有属性表」,
 * 而是一块**读不懂的文档头**。按全系统的失败语义,它落 `source-fallback`,原文
 * 可见(reason `md:yaml`),而不是悄悄把这几行吞掉。
 *
 * ── 偏移 ────────────────────────────────────────────────────────────────
 * 返回的 `end` 是正文起点(收尾行之后)。正文块的源偏移要加上这个基数 —— 身份号
 * 按源偏移派生(`origin`),不加的话 frontmatter 之后的每一块都会指回文档头。
 */

/** 文档头:要么是一块 properties(或它的失败态),要么什么都不是。 */
export interface FrontmatterHead {
  block: BlockModel
  /** 正文从源文本的哪个下标开始(含收尾行之后的那一个换行)。 */
  end: number
}

/** 收尾行:三个连字符或三个点,只允许行尾空白。 */
const CLOSING_LINE = /^(?:---|\.\.\.)[ \t]*$/

/**
 * 认文档头。只在**第一行**是 `---` 时往下找收尾行;找不到就答 `undefined`。
 *
 * 手写切行而不是 `split('\n')`:流式期间这个函数每帧跑一次,而 frontmatter 通常
 * 只有几行 —— 造一个全长行数组是给整个文档付账,这里只给文档头付账。
 */
export function readFrontmatter(text: string): FrontmatterHead | undefined {
  if (!text.startsWith('---')) return undefined

  const firstLineEnd = text.indexOf('\n')
  if (firstLineEnd === -1) return undefined
  // 第一行必须**只有** `---`(允许行尾空白与 CRLF 的 `\r`)。
  if (text.slice(0, firstLineEnd).replace(/\r$/, '').trimEnd() !== '---') return undefined

  let pos = firstLineEnd + 1
  while (pos <= text.length) {
    const lineEnd = text.indexOf('\n', pos)
    const atEof = lineEnd === -1
    const end = atEof ? text.length : lineEnd
    const line = text.slice(pos, end).replace(/\r$/, '')

    if (CLOSING_LINE.test(line)) {
      const bodyStart = atEof ? text.length : lineEnd + 1
      const source = text.slice(0, bodyStart)
      const yaml = text.slice(firstLineEnd + 1, pos)
      return { block: toBlock(yaml, source), end: bodyStart }
    }
    if (atEof) return undefined
    pos = lineEnd + 1
  }
  return undefined
}

function toBlock(yaml: string, source: string): BlockModel {
  let data: unknown
  try {
    data = parseYaml(yaml)
  } catch {
    return { kind: 'source-fallback', reason: 'md:yaml', source }
  }

  // 空 frontmatter(`---\n---`)是合法的空映射。`yaml.parse('')` 答 null。
  if (data === null || data === undefined) return { kind: 'properties', entries: [], source }
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { kind: 'source-fallback', reason: 'md:yaml', source }
  }

  const entries: PropertyEntry[] = []
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    entries.push({ key, value: toValue(value) })
  }
  return { kind: 'properties', entries, source }
}

/**
 * YAML 值 → 属性值。四档之外的一律折成文本,而不是丢弃或抛错:
 * 一条认不出的值不该让整块属性表变成源码。
 */
function toValue(value: unknown): PropertyValue {
  if (typeof value === 'boolean') return { type: 'boolean', value }
  if (typeof value === 'number') return { type: 'number', text: String(value) }
  if (typeof value === 'string') return { type: 'text', text: value }
  if (value === null || value === undefined) return { type: 'text', text: '' }
  if (Array.isArray(value)) return { type: 'list', items: value.map(listItemText) }
  return { type: 'text', text: stableText(value) }
}

/** 列表项:标量原样,嵌套结构给一段 JSON —— 与 `toValue` 的兜底同一条口径。 */
function listItemText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return stableText(value)
}

function stableText(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
