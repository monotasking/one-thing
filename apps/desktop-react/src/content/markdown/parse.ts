import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfmStrikethroughCjkFriendly } from 'micromark-extension-cjk-friendly-gfm-strikethrough'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-math'
import { withCjkAutolinks } from './cjk-autolink'
import { readFrontmatter } from './frontmatter'
import { normalizeMathDelimiters } from './math-delimiters'
import { mdastToBlocks, type ParsedBlock } from './to-blocks'


const EXTENSIONS = [withCjkAutolinks(gfm()), math(), cjkFriendlyExtension(), gfmStrikethroughCjkFriendly()]
const MDAST_EXTENSIONS = [gfmFromMarkdown(), mathFromMarkdown()]

export function parseMarkdownTree(text: string) {
  return fromMarkdown(normalizeMathDelimiters(text), {
    extensions: EXTENSIONS,
    mdastExtensions: MDAST_EXTENSIONS,
  })
}

export function parseMarkdown(text: string): ParsedBlock[] {
  if (!text) return []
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
