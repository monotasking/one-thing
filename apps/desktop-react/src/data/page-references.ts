import {
  createPageToken,
  extractPageTokens,
} from '@shared/prompts/prompt-references'
import type { MessageAttachment } from '@shared/ipc/chat'
import { browserTabOf, browserTabsQuery, readBrowserPage } from './browser-source'


export { createPageToken }

export interface MaterializedPages {
  text: string
  attachments: MessageAttachment[]
}

export function pageReferenceLabel(row: { title?: string; url?: string } | undefined): string {
  if (!row) return ''
  if (row.title) return row.title
  if (!row.url) return ''
  try {
    return new URL(row.url).hostname
  } catch {
    return row.url
  }
}

export async function materializePageReferences(draft: string): Promise<MaterializedPages> {
  if (!draft.includes('{{page:')) return { text: draft, attachments: [] }

  await browserTabsQuery.ensure().catch(() => undefined)

  const { text: stripped, pages } = extractPageTokens(draft, (tabId) => {
    const row = browserTabOf(tabId)
    return row ? { url: row.url, title: row.title } : null
  })
  const text = stripped.trim()
  if (pages.length === 0) return { text, attachments: [] }

  const attachments = await Promise.all(
    pages.map(async (page, index) => {
      let body = ''
      try {
        body = (await readBrowserPage(page.tabId)).text
      } catch {
      }
      const name = pageReferenceLabel(page) || page.url
      return {
        id: `page-${index}-${page.tabId}`,
        fileName: name,
        mimeType: 'text/plain',
        size: body.length,
        mediaType: 'file' as const,
        sourceUrl: page.url,
        sourceTitle: page.title,
        excerpt: body,
      }
    }),
  )
  return { text, attachments }
}
