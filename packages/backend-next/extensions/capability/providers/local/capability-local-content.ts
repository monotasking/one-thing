import { PageFetchError, type FetchedPage } from '../../capability-web-fetch.js'
import { htmlPage } from './capability-local-html.js'
import { pdfText } from './capability-local-pdf.js'
import type { PageBytes } from './capability-local-request.js'

const HTML_MIMES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml'])
const TEXT_MIME = /^text\/|[/+](?:json|xml|yaml|x-yaml|javascript|x-javascript|toml|x-ndjson)$/
const UNTYPED_MIMES: ReadonlySet<string> = new Set(['', 'application/octet-stream', 'binary/octet-stream'])
const SNIFF_BYTES = 2048

export async function pageContent(page: PageBytes): Promise<FetchedPage> {
  if (page.bytes.toString('latin1', 0, 5) === '%PDF-') return pdfPage(page)
  if (HTML_MIMES.has(page.mime)) return readableHtml(page)
  const untyped = UNTYPED_MIMES.has(page.mime) && !page.bytes.subarray(0, SNIFF_BYTES).includes(0)
  if (!untyped && !TEXT_MIME.test(page.mime)) throw new PageFetchError('unsupported-type', { mime: page.mime || 'application/octet-stream' })
  const text = decoded(page).trim()
  if (text === '') throw new PageFetchError('no-text')
  return { url: page.url, markdown: text }
}

function readableHtml(page: PageBytes): FetchedPage {
  const { title, markdown, needsScript } = htmlPage(decoded(page), page.url)
  const found: FetchedPage = { url: page.url, ...(title === '' ? {} : { title }), markdown }
  if (needsScript) throw new PageFetchError('needs-script', {}, markdown === '' ? null : found)
  if (markdown === '') throw new PageFetchError('no-text')
  return found
}

async function pdfPage(page: PageBytes): Promise<FetchedPage> {
  const { pages, totalPages } = await pdfText(page.bytes)
  const body = pages.map((text, index) => `[p.${index + 1}/${totalPages}]\n\n${text}`).join('\n\n')
  return { url: page.url, markdown: body }
}

function decoded(page: PageBytes): string {
  const declared = page.charset ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(page.bytes.toString('latin1', 0, SNIFF_BYTES))?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(declared).decode(page.bytes)
  } catch {
    return new TextDecoder().decode(page.bytes)
  }
}
