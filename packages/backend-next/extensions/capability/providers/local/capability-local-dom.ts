import { parseHTML } from 'linkedom'

export interface PageElement {
  readonly nodeName: string
  readonly textContent: string | null
  readonly innerHTML: string
  readonly childNodes: Iterable<PageElement>
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  removeAttribute(name: string): void
  querySelector(selector: string): PageElement | null
  querySelectorAll(selector: string): Iterable<PageElement>
  append(...nodes: readonly PageElement[]): void
  replaceWith(node: PageElement): void
  remove(): void
}

export interface PageDocument extends PageElement {
  readonly body: PageElement
  createElement(name: string): PageElement
}

const PAGE_TAGS = /<!doctype[^>]*>|<\/?(?:html|head|body)(?:\s[^>]*)?>/gi

export function documentOf(html: string): PageDocument {
  const whole = /<html[\s>]/i.test(html) && /<body[\s>]/i.test(html)
  const { document } = parseHTML(whole ? html : `<!doctype html><html><body>${html.replace(PAGE_TAGS, '')}</body></html>`) as unknown as { readonly document: PageDocument }
  return document
}
