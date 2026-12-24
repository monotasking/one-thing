import { gfm } from '@joplin/turndown-plugin-gfm'
import { Readability } from '@mozilla/readability'
import TurndownService from 'turndown'
import { documentOf, type PageDocument, type PageElement } from './capability-local-dom.js'

const NOT_CONTENT = 'title, script, style, noscript, template, svg, iframe, link, meta'
const PAGE_FRAME = 'nav, header, footer, aside, form, button, select, [role="navigation"], [role="banner"], [role="contentinfo"]'
const ARTICLE_SHARE = 0.3
const ARTICLE_SEARCH_LIMIT_CHARS = 300_000
const LAYOUT_CELL = 'td table, td div, td p, td ul, td ol, td pre, td h1, td h2, td h3'
const SCRIPT_SHELL_TEXT_CHARS = 500
const SCRIPT_SHELL_SCRIPTS = 3

export interface HtmlPage {
  readonly title: string
  readonly markdown: string
  readonly needsScript: boolean
}

export function htmlPage(html: string, address: string): HtmlPage {
  const document = documentOf(html)
  const scripts = [...document.querySelectorAll('script')].length
  const title = squeezed(document.querySelector('title')?.textContent ?? '')
  const base = URL.parse(document.querySelector('base[href]')?.getAttribute('href') ?? '', address)?.href ?? address
  for (const element of document.querySelectorAll(NOT_CONTENT)) element.remove()
  settleLinks(document, base)
  settleImages(document, base)
  openLayoutTables(document)
  const whole = document.body.innerHTML
  const wholeChars = squeezed(document.body.textContent ?? '').length
  const article = articleOf(document, whole.length)
  return {
    title: article?.title || title,
    markdown: markdownOf(article?.html ?? withoutFrame(whole)),
    needsScript: wholeChars < SCRIPT_SHELL_TEXT_CHARS && scripts > SCRIPT_SHELL_SCRIPTS,
  }
}

function articleOf(document: PageDocument, htmlChars: number): { readonly title: string; readonly html: string } | null {
  if (htmlChars > ARTICLE_SEARCH_LIMIT_CHARS) return null
  const proseChars = proseCharsOf(document.body)
  const article = new Readability(document as never).parse()
  if (typeof article?.content !== 'string') return null
  const found = proseCharsOf(documentOf(article.content).body)
  return found > 0 && found >= proseChars * ARTICLE_SHARE ? { title: squeezed(article.title ?? ''), html: article.content } : null
}

function proseCharsOf(body: PageElement): number {
  const linked = [...body.querySelectorAll('a[href]')].reduce((sum, link) => sum + squeezed(link.textContent ?? '').length, 0)
  return squeezed(body.textContent ?? '').length - linked
}

function openLayoutTables(document: PageDocument): void {
  for (const table of [...document.querySelectorAll('table')].reverse()) {
    if (table.querySelector(LAYOUT_CELL) === null || table.querySelector('th') !== null) continue
    for (const part of [...table.querySelectorAll('tbody, thead, tfoot, tr, td'), table]) {
      const block = document.createElement('div')
      block.append(...part.childNodes)
      part.replaceWith(block)
    }
  }
}

function settleLinks(document: PageDocument, base: string): void {
  for (const link of document.querySelectorAll('a[href]')) {
    if (squeezed(link.textContent ?? '') === '' && link.querySelector('img[alt]') === null) {
      link.remove()
      continue
    }
    const target = link.getAttribute('href') ?? ''
    const url = target.startsWith('#') ? null : URL.parse(target, base)
    if (url === null || !['http:', 'https:', 'mailto:'].includes(url.protocol)) link.removeAttribute('href')
    else link.setAttribute('href', url.href)
  }
}

function settleImages(document: PageDocument, base: string): void {
  for (const image of document.querySelectorAll('img')) {
    const url = URL.parse(image.getAttribute('src') ?? '', base)
    if (url === null || !url.protocol.startsWith('http') || squeezed(image.getAttribute('alt') ?? '') === '') image.remove()
    else image.setAttribute('src', url.href)
  }
}

function withoutFrame(html: string): string {
  const document = documentOf(html)
  for (const element of document.querySelectorAll(PAGE_FRAME)) element.remove()
  return squeezed(document.body.textContent ?? '') === '' ? html : document.body.innerHTML
}

function markdownOf(html: string): string {
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  turndown.use(gfm)
  turndown.addRule('one-line-link', {
    filter: (node) => node.nodeName === 'A' && node.getAttribute('href') !== null,
    replacement: (content, node) => (squeezed(content) === '' ? '' : `[${squeezed(content)}](${(node as PageElement).getAttribute('href') ?? ''})`),
  })
  return turndown.turndown(html).replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}

function squeezed(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
