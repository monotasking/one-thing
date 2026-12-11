import { defaultRefTagText } from '@shared/references/ref-tag'
import type { RefTag } from '@shared/references/ref-tag'
import type { ImageRef } from './blocks'


export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'emphasis'; strong: boolean; children: InlineNode[] }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] }
  | { type: 'image'; ref: ImageRef; alt: string; title?: string }
  | { type: 'math'; tex: string }
  | { type: 'citation'; sourceId: string; index: number }
  | { type: 'ref'; tag: RefTag }

export function inlineText(nodes: readonly InlineNode[]): string {
  let out = ''
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
      case 'code':
        out += node.text
        break
      case 'emphasis':
      case 'strike':
      case 'link':
        out += inlineText(node.children)
        break
      case 'image':
        out += node.alt
        break
      case 'math':
        out += node.tex
        break
      case 'citation':
        break
      case 'ref':
        out += defaultRefTagText(node.tag)
        break
    }
  }
  return out
}
