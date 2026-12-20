import { formatRefTag } from '@shared/references/ref-tag'
import { imageRefMarkdown } from '../../asset/image-ref'
import type { BlockModel } from '../../../model/blocks'
import { inlineText, type InlineNode } from '../../../model/inline'

type TableModel = Extract<BlockModel, { kind: 'table' }>


export function tableToMarkdown(model: TableModel): string {
  const head = model.head.map(cellToMarkdown)
  const width = Math.max(head.length, ...model.rows.map((row) => row.length), 1)
  const lines = [
    row(pad(head, width)),
    row(new Array(width).fill('---')),
    ...model.rows.map((cells) => row(pad(cells.map(cellToMarkdown), width))),
  ]
  return lines.join('\n')
}

function row(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`
}

function pad(cells: readonly string[], width: number): string[] {
  const out = [...cells]
  while (out.length < width) out.push('')
  return out
}

export function tableToCsv(model: TableModel): string {
  const rows = [model.head, ...model.rows]
  return rows.map((cells) => cells.map((cell) => csvField(inlineText(cell))).join(',')).join('\n')
}

function csvField(text: string): string {
  if (!/[",\n\r]/.test(text)) return text
  return `"${text.replace(/"/g, '""')}"`
}

export function columnToText(model: TableModel, column: number): string {
  return model.rows.map((cells) => inlineText(cells[column] ?? [])).join('\n')
}

export function rowToText(model: TableModel, row: number): string {
  return (model.rows[row] ?? []).map((cell) => inlineText(cell)).join('\t')
}

export function numericColumns(model: TableModel): boolean[] {
  const width = Math.max(model.head.length, ...model.rows.map((row) => row.length), 0)
  const out: boolean[] = []
  for (let col = 0; col < width; col += 1) {
    let seen = 0
    let numeric = true
    for (const row of model.rows) {
      const text = inlineText(row[col] ?? []).trim()
      if (text === '') continue
      seen += 1
      if (!isNumericCell(text)) {
        numeric = false
        break
      }
    }
    out.push(numeric && seen > 0)
  }
  return out
}

const NUMERIC = /^[+-]?[$¥€£]?\d{1,3}(?:,\d{3})*(?:\.\d+)?%?$|^[+-]?[$¥€£]?\d+(?:\.\d+)?%?$/

function isNumericCell(text: string): boolean {
  return NUMERIC.test(text)
}

export function cellToMarkdown(nodes: readonly InlineNode[]): string {
  return nodes.map(nodeToMarkdown).join('')
}

function nodeToMarkdown(node: InlineNode): string {
  switch (node.type) {
    case 'text':
      return node.text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    case 'code':
      return `\`${node.text.replace(/\|/g, '\\|')}\``
    case 'emphasis':
      return node.strong ? `**${cellToMarkdown(node.children)}**` : `*${cellToMarkdown(node.children)}*`
    case 'strike':
      return `~~${cellToMarkdown(node.children)}~~`
    case 'link':
      return `[${cellToMarkdown(node.children)}](${node.href})`
    case 'image':
      return imageRefMarkdown(node.ref, node.alt, node.title)
    case 'math':
      return node.tex === '' || /\$|^\s|\s$/.test(node.tex) ? `$$${node.tex}$$` : `$${node.tex}$`
    case 'citation':
      return ''
    case 'ref':
      return formatRefTag(node.tag).replace(/\|/g, '\\|')
  }
}
