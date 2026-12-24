import { extractText, getDocumentProxy } from 'unpdf'
import { PageFetchError } from '../../capability-web-fetch.js'

export const PDF_PAGE_LIMIT = 200

const GARBLED_SHARE = 0.02
const NOT_WRITTEN_CHARS = /(?![\t\n\r])[\p{Cc}\p{Cn}\p{Co}\ufffd]/gu

export interface PdfText {
  readonly pages: readonly string[]
  readonly totalPages: number
}

export async function pdfText(bytes: Uint8Array): Promise<PdfText> {
  const read = await readPages(bytes).catch((err: unknown) => {
    throw new PageFetchError('pdf-unreadable', { reason: err instanceof Error ? err.message : String(err) })
  })
  const text = read.pages.join('')
  if (text === '' || (text.match(NOT_WRITTEN_CHARS)?.length ?? 0) > text.length * GARBLED_SHARE) throw new PageFetchError('pdf-no-text', { pages: read.totalPages })
  return read
}

async function readPages(bytes: Uint8Array): Promise<PdfText> {
  const document = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 })
  try {
    const pages = Array.from({ length: Math.min(document.numPages, PDF_PAGE_LIMIT) }, (_, index) => index + 1)
    const { text } = await extractText(document, { pages, mergePages: false })
    return { pages: text.map((page) => page.trim()), totalPages: document.numPages }
  } finally {
    await document.loadingTask.destroy()
  }
}
