import { scanRefTags } from '@shared/references/ref-tag'
import type { BlockContent, Code, List, ListItem, Paragraph, PhrasingContent, RootContent, Table } from 'mdast'
import type { Math as MathFlow } from 'mdast-util-math'
import type { BlockModel, ListItemModel } from '../model/blocks'
import { inlineText, type InlineNode } from '../model/inline'
import { routeFence } from './fence'
import { toInline } from './to-inline'
import { splitWikiEmbeds, type WikiEmbedPiece } from './wiki-embed'
import { imageRefOfHref } from './image-target'


export interface ParsedBlock {
  block: BlockModel
  offset: number
  end: number
}

export function mdastToBlocks(
  nodes: readonly RootContent[],
  source: string,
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
      return { kind: 'divider' }

    case 'html':
      return translateRefTagBlock(node.value) ?? fallback(node, source, `md:${node.type}`)

    default:
      return fallback(node, source, `md:${node.type}`)
  }
}

function translateRefTagBlock(value: string): BlockModel | undefined {
  const hits = scanRefTags(value)
  if (hits.length === 0) return undefined

  const inline: InlineNode[] = []
  let cursor = 0
  for (const hit of hits) {
    const between = value.slice(cursor, hit.start)
    if (between.trim() !== '') return undefined
    if (between && inline.length > 0) inline.push({ type: 'text', text: between })
    inline.push({ type: 'ref', tag: hit.tag })
    cursor = hit.end
  }
  if (value.slice(cursor).trim() !== '') return undefined

  return { kind: 'paragraph', inline }
}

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
  if (only?.type === 'link') {
    const ref = imageRefOfHref(only.url)
    if (ref) return { kind: 'image', ref, alt: inlineText(toInline(only.children, source)) }
  }
  if (only?.type === 'text') {
    const embed = onlyWikiEmbed(only.value)
    if (embed) {
      return { kind: 'image', ref: { kind: 'embed', target: embed.target }, alt: embed.tail ?? '' }
    }
  }
  if (only?.type === 'inlineMath' && isDisplayDelimiter(source, only.position?.start.offset)) {
    return { kind: 'math', source: only.value, closed: true }
  }
  return { kind: 'paragraph', inline: toInline(node.children, source) }
}

function onlyWikiEmbed(value: string): Extract<WikiEmbedPiece, { type: 'embed' }> | undefined {
  const pieces = splitWikiEmbeds(value).filter((piece) => piece.type === 'embed' || piece.text.trim() !== '')
  const only = pieces.length === 1 ? pieces[0] : undefined
  return only?.type === 'embed' ? only : undefined
}

function isDisplayDelimiter(source: string, start: number | undefined): boolean {
  if (start === undefined) return false
  const head = source.slice(start, start + 2)
  return head === '$$' || head === '\\['
}

function isBlankText(node: PhrasingContent): boolean {
  return node.type === 'text' && node.value.trim() === ''
}

function translateCode(node: Code, source: string): BlockModel {
  const start = node.position?.start.offset ?? 0
  const end = node.position?.end.offset ?? source.length
  const raw = source.slice(start, end)
  const indented = !/^\s{0,3}(`{3,}|~{3,})/.test(raw)
  const closed = indented || CLOSING_FENCE.test(raw)
  return routeFence(node.lang ?? null, node.value, closed)
}

const CLOSING_FENCE = /\n\s{0,3}(`{3,}|~{3,})[ \t]*$/

function translateMath(node: MathFlow, source: string): BlockModel {
  const start = node.position?.start.offset ?? 0
  const end = node.position?.end.offset ?? source.length
  const raw = source.slice(start, end)
  return { kind: 'math', source: node.value, closed: CLOSING_MATH.test(raw) }
}

const CLOSING_MATH = /\n[ \t>]*(\$\$+|\\\])[ \t]*$/

function translateList(node: List, source: string): BlockModel {
  return {
    kind: 'list',
    ordered: node.ordered === true,
    items: node.children.map((child) => translateListItem(child, source)),
  }
}

function translateListItem(item: ListItem, source: string): ListItemModel {
  return {
    blocks: item.children.map((child) => translate(child, source)),
    checked: typeof item.checked === 'boolean' ? item.checked : null,
  }
}

function translateTable(node: Table, source: string): BlockModel {
  const rows = node.children.map((row) => row.children.map((cell) => toInline(cell.children, source)))
  const [head = [], ...body] = rows
  return { kind: 'table', head, rows: body }
}

function fallback(node: RootContent, source: string, reason: string): BlockModel {
  return { kind: 'source-fallback', reason, source: rawBlockText(node, source) }
}

function rawBlockText(node: BlockContent | RootContent, source: string): string {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (typeof start === 'number' && typeof end === 'number') return source.slice(start, end)
  return 'value' in node && typeof node.value === 'string' ? node.value : ''
}
