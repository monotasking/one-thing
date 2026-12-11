
export interface WordToken {
  readonly start: number
  readonly text: string
}

const CACHE_CAPACITY = 500
const cache = new Map<string, readonly WordToken[]>()

export function tokenizeWords(text: string): readonly WordToken[] {
  const hit = cache.get(text)
  if (hit) {
    cache.delete(text)
    cache.set(text, hit)
    return hit
  }
  const tokens = split(text)
  cache.set(text, tokens)
  if (cache.size > CACHE_CAPACITY) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return tokens
}

export function __resetWordTokenCacheForTests(): void {
  cache.clear()
}

function split(text: string): readonly WordToken[] {
  if (text === '') return []
  if (isAllAscii(text)) return splitAscii(text)
  return splitSegmenter(text)
}

function splitAscii(text: string): readonly WordToken[] {
  const tokens: WordToken[] = []
  let i = 0
  while (i < text.length) {
    const wordStart = i
    const alnum = isAsciiAlnum(text.charCodeAt(i))
    while (i < text.length && isAsciiAlnum(text.charCodeAt(i)) === alnum) i += 1
    if (tokens.length > 0 && !alnum) {
      const prev = tokens[tokens.length - 1]!
      tokens[tokens.length - 1] = { start: prev.start, text: prev.text + text.slice(wordStart, i) }
    } else {
      tokens.push({ start: wordStart, text: text.slice(wordStart, i) })
    }
  }
  return tokens
}

function isAllAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) return false
  }
  return true
}

function isAsciiAlnum(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function splitSegmenter(text: string): readonly WordToken[] {
  const Segmenter = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (Segmenter === undefined) return splitFallback(text)
  const segmenter = new Segmenter(undefined, { granularity: 'word' })
  const tokens: WordToken[] = []
  for (const segment of segmenter.segment(text)) {
    const wordLike = segment.isWordLike && !/^\s*$/.test(segment.segment)
    if (!wordLike) {
      if (tokens.length === 0) tokens.push({ start: segment.index, text: segment.segment })
      else {
        const prev = tokens[tokens.length - 1]!
        tokens[tokens.length - 1] = { start: prev.start, text: prev.text + segment.segment }
      }
      continue
    }
    tokens.push({ start: segment.index, text: segment.segment })
  }
  return tokens
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => cache.clear())
}

function splitFallback(text: string): readonly WordToken[] {
  const tokens: WordToken[] = []
  const re = /\S+|\s+/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const piece = match[0]
    if (tokens.length > 0 && /^\s+$/.test(piece)) {
      const prev = tokens[tokens.length - 1]!
      tokens[tokens.length - 1] = { start: prev.start, text: prev.text + piece }
    } else {
      tokens.push({ start: match.index, text: piece })
    }
  }
  return tokens
}
