import type { HighlighterCore, ThemedToken } from 'shiki/types'


import { LANGUAGES } from '../../data/languages'

type Highlighter = HighlighterCore

let highlighter: Highlighter | undefined
let loading: Promise<Highlighter | undefined> | undefined

export function loadHighlighter(): Promise<Highlighter | undefined> {
  if (highlighter) return Promise.resolve(highlighter)
  loading ??= createHighlighter().then(
    (made) => {
      highlighter = made
      return made
    },
    () => undefined,
  )
  return loading
}

async function createHighlighter(): Promise<Highlighter> {
  const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
  ])
  return createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: [import('shiki/themes/vitesse-light.mjs'), import('shiki/themes/vitesse-dark.mjs')],
    langs: LANGUAGES.map((lang) => lang.grammar()),
  })
}

export const HIGHLIGHT_THEMES = {
  light: 'vitesse-light',
  dark: 'vitesse-dark',
} as const

export type HighlightMode = keyof typeof HIGHLIGHT_THEMES

export const HIGHLIGHT_THEME = HIGHLIGHT_THEMES.light

export type HighlightedLines = readonly (readonly ThemedToken[])[]

const CACHE = new Map<string, HighlightedLines>()
const CACHE_MAX = 64

export function highlight(
  source: string,
  lang: string | null,
  mode: HighlightMode = 'light',
): HighlightedLines | undefined {
  if (!highlighter || !lang) return undefined
  const resolved = highlighter.getLoadedLanguages().includes(lang) ? lang : undefined
  if (!resolved) return undefined

  const key = `${mode}\u0000${resolved}\u0000${source}`
  const hit = CACHE.get(key)
  if (hit) return hit

  try {
    const { tokens } = highlighter.codeToTokens(source, {
      lang: resolved,
      theme: HIGHLIGHT_THEMES[mode],
    })
    if (CACHE.size >= CACHE_MAX) CACHE.clear()
    CACHE.set(key, tokens)
    return tokens
  } catch {
    return undefined
  }
}

export function resetHighlighterForTest(): void {
  highlighter = undefined
  loading = undefined
  CACHE.clear()
}
