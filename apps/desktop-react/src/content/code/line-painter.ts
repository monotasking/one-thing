import type { HighlighterCore, ThemedToken } from 'shiki/types'
import type { StateStack } from 'shiki/textmate'
import { HIGHLIGHT_THEMES, loadHighlighter } from './highlight'
import type { HighlightMode } from './highlight'

const LINE_TIME_LIMIT_MS = 500
const COLD_RETRIES = 3
const LONGEST_PAINTED_LINE = 5000

export interface PaintedLine {
  readonly tokens: readonly ThemedToken[]
  readonly after: StateStack
}

export interface LineGrammar {
  readonly initial: StateStack
  paint(text: string, before: StateStack): PaintedLine
}

interface Entry {
  readonly text: string
  before?: StateStack
  after?: StateStack
  tokens?: readonly ThemedToken[]
}

export class LinePainter {
  readonly #grammar: LineGrammar
  #entries: Entry[] = []
  #next = 0

  constructor(grammar: LineGrammar) {
    this.#grammar = grammar
  }

  get done(): boolean {
    return this.#next >= this.#entries.length
  }

  update(lines: readonly string[]): void {
    const old = this.#entries
    const shared = Math.min(old.length, lines.length)
    let head = 0
    while (head < shared && old[head].text === lines[head]) head += 1
    if (head === old.length && head === lines.length) return
    let tail = 0
    while (tail < shared - head && old[old.length - 1 - tail].text === lines[lines.length - 1 - tail]) tail += 1
    const fresh = lines.slice(head, lines.length - tail).map((text): Entry => ({ text }))
    this.#entries = [...old.slice(0, head), ...fresh, ...old.slice(old.length - tail)]
    this.#next = Math.min(this.#next, head)
  }

  paintFor(budgetMs: number): boolean {
    const until = performance.now() + budgetMs
    let state = this.#next === 0 ? this.#grammar.initial : this.#entries[this.#next - 1].after ?? this.#grammar.initial
    while (this.#next < this.#entries.length) {
      const entry = this.#entries[this.#next]
      if (!entry.after || !entry.before?.equals(state)) {
        const painted = this.#grammar.paint(entry.text, state)
        this.#entries[this.#next] = { text: entry.text, before: state, ...painted }
        state = painted.after
        this.#next += 1
        if (performance.now() > until) return this.done
      } else {
        state = entry.after
        this.#next += 1
      }
    }
    return true
  }

  tokensAt(index: number): readonly ThemedToken[] | undefined {
    return this.#entries[index]?.tokens
  }
}

export async function loadLineGrammar(lang: string, mode: HighlightMode): Promise<LineGrammar | null> {
  const [highlighter, textmate] = await Promise.all([loadHighlighter(), import('shiki/textmate')])
  if (!highlighter?.getLoadedLanguages().includes(lang)) return null
  return grammarFrom(highlighter, textmate, lang, mode)
}

function grammarFrom(highlighter: HighlighterCore, { INITIAL, EncodedTokenMetadata }: typeof import('shiki/textmate'), lang: string, mode: HighlightMode): LineGrammar {
  const grammar = highlighter.getLanguage(lang)
  return {
    initial: INITIAL,
    paint(text, before) {
      if (text.length > LONGEST_PAINTED_LINE) return { tokens: [{ content: text, offset: 0 }], after: before }
      const { colorMap } = highlighter.setTheme(HIGHLIGHT_THEMES[mode])
      let line = grammar.tokenizeLine2(text, before, LINE_TIME_LIMIT_MS)
      for (let retry = 0; line.stoppedEarly && retry < COLD_RETRIES; retry += 1) line = grammar.tokenizeLine2(text, before, LINE_TIME_LIMIT_MS)
      const tokens: ThemedToken[] = []
      for (let at = 0; at < line.tokens.length; at += 2) {
        const offset = line.tokens[at]
        const content = text.slice(offset, line.tokens[at + 2] ?? text.length)
        if (content === '') continue
        const color = colorMap[EncodedTokenMetadata.getForeground(line.tokens[at + 1])]
        const fontStyle = EncodedTokenMetadata.getFontStyle(line.tokens[at + 1])
        const last = tokens.at(-1)
        if (last && last.color === color && last.fontStyle === fontStyle) last.content += content
        else tokens.push({ content, offset, color, fontStyle })
      }
      return { tokens, after: line.ruleStack }
    },
  }
}
