
export type BrowserSearchEngineId = 'google' | 'bing' | 'baidu' | 'duckduckgo'

export interface BrowserSearchEngine {
  id: BrowserSearchEngineId
  name: string
  shortName: string
  token: string
  homeUrl: string
  searchUrl: string
}

export const DEFAULT_BROWSER_SEARCH_ENGINE_ID: BrowserSearchEngineId = 'google'

export const BROWSER_SEARCH_ENGINES: readonly BrowserSearchEngine[] = [
  {
    id: 'google',
    name: '谷歌 Google',
    shortName: '谷歌',
    token: 'G',
    homeUrl: 'https://www.google.com/',
    searchUrl: 'https://www.google.com/search?q=%s',
  },
  {
    id: 'bing',
    name: '必应 Bing',
    shortName: '必应',
    token: 'B',
    homeUrl: 'https://www.bing.com/',
    searchUrl: 'https://www.bing.com/search?q=%s',
  },
  {
    id: 'baidu',
    name: '百度',
    shortName: '百度',
    token: '百',
    homeUrl: 'https://www.baidu.com/',
    searchUrl: 'https://www.baidu.com/s?wd=%s',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    shortName: 'DDG',
    token: 'D',
    homeUrl: 'https://duckduckgo.com/',
    searchUrl: 'https://duckduckgo.com/?q=%s',
  },
]

export function resolveBrowserSearchEngine(id: string | null | undefined): BrowserSearchEngine {
  return (
    BROWSER_SEARCH_ENGINES.find((engine) => engine.id === id) ??
    BROWSER_SEARCH_ENGINES.find((engine) => engine.id === DEFAULT_BROWSER_SEARCH_ENGINE_ID)!
  )
}

export function isBrowserSearchInput(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (/^[a-z]+:\/\//i.test(trimmed)) return false
  return /\s/.test(trimmed) || !/\./.test(trimmed)
}

export function resolveBrowserOmniboxInput(raw: string, engine: BrowserSearchEngine): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (isBrowserSearchInput(trimmed)) {
    return engine.searchUrl.replace('%s', encodeURIComponent(trimmed))
  }
  if (/^[a-z]+:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}
