import { isRefCloseTag, parseRefOpenTag, parseRefTag } from '@shared/references/ref-tag'
import type { PhrasingContent } from 'mdast'
import type { InlineMath } from 'mdast-util-math'
import { inlineText, type InlineNode } from '../model/inline'
import { splitWikiEmbeds } from './wiki-embed'
import { imageRefOfHref } from './image-target'

export function toInline(nodes: readonly PhrasingContent[], source: string): InlineNode[] {
  const out: InlineNode[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]

    if (node.type === 'html') {
      const eaten = takeRefTag(nodes, index, source, out)
      if (eaten > 0) {
        index += eaten - 1
        continue
      }
    }

    switch (node.type) {
      case 'text':
        for (const piece of splitWikiEmbeds(node.value)) {
          if (piece.type === 'text') push(out, { type: 'text', text: piece.text })
          else out.push({
            type: 'image',
            ref: { kind: 'embed', target: piece.target },
            alt: piece.tail ?? '',
          })
        }
        break

      case 'inlineCode':
        out.push({ type: 'code', text: node.value })
        break

      case 'strong':
        out.push({ type: 'emphasis', strong: true, children: toInline(node.children, source) })
        break

      case 'emphasis':
        out.push({ type: 'emphasis', strong: false, children: toInline(node.children, source) })
        break

      case 'delete':
        out.push({ type: 'strike', children: toInline(node.children, source) })
        break

      case 'link': {
        const image = imageRefOfHref(node.url)
        if (image) {
          out.push({ type: 'image', ref: image, alt: inlineText(toInline(node.children, source)) })
          break
        }
        out.push({ type: 'link', href: node.url, children: toInline(node.children, source) })
        break
      }

      case 'image':
        out.push({
          type: 'image',
          ref: { kind: 'url', url: node.url },
          alt: node.alt ?? '',
          title: node.title ?? undefined,
        })
        break

      case 'inlineMath':
        if (isTextMath(node, source)) {
          out.push({ type: 'math', tex: node.value })
        } else {
          push(out, { type: 'text', text: rawText(node, source) })
        }
        break

      case 'break':
        push(out, { type: 'text', text: '\n' })
        break

      default:
        push(out, { type: 'text', text: rawText(node, source) })
        break
    }
  }
  return out
}

function takeRefTag(
  nodes: readonly PhrasingContent[],
  at: number,
  source: string,
  out: InlineNode[],
): number {
  const open = parseRefOpenTag((nodes[at] as { value: string }).value)
  if (!open) return 0

  if (open.selfClosing) {
    out.push({ type: 'ref', tag: open.tag })
    return 1
  }

  for (let i = at + 1; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (node.type !== 'html') continue
    if (!isRefCloseTag(node.value)) break
    const from = nodes[at].position?.start.offset
    const to = node.position?.end.offset
    if (typeof from !== 'number' || typeof to !== 'number') break
    const tag = parseRefTag(source.slice(from, to))
    if (!tag) break
    out.push({ type: 'ref', tag })
    return i - at + 1
  }
  return 0
}

function push(out: InlineNode[], node: InlineNode & { type: 'text' }): void {
  const last = out[out.length - 1]
  if (last && last.type === 'text') {
    out[out.length - 1] = { type: 'text', text: last.text + node.text }
    return
  }
  out.push(node)
}

function isTextMath(node: InlineMath, source: string): boolean {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (start === undefined || end === undefined) return true

  const head = source.slice(start, start + 2)
  if (head === '\\(' || head === '\\[') return true

  let run = 0
  while (source[start + run] === '$') run += 1
  if (run !== 1) return true

  const inner = source.slice(start + 1, end - 1)
  if (inner === '') return false
  if (/\s/.test(inner[0]) || /\s/.test(inner[inner.length - 1])) return false
  const after = source[end]
  return after === undefined || !/[0-9]/.test(after)
}

function rawText(node: PhrasingContent, source: string): string {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (typeof start === 'number' && typeof end === 'number') return source.slice(start, end)
  return 'value' in node && typeof node.value === 'string' ? node.value : ''
}
