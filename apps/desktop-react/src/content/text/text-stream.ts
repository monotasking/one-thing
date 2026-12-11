
export interface TextBlock {
  readonly id: string
  readonly text: string
}

export interface TextFrame {
  readonly blocks: readonly TextBlock[]
  readonly cut: number
  readonly tail: string
}

export const TAIL_LIMIT = 4000

export const FORCE_CUT_FLOOR = 2000

export function stableTextCut(text: string, prevCut: number): number {
  const from = prevCut < 0 ? 0 : prevCut > text.length ? text.length : prevCut

  const nl = text.lastIndexOf('\n')
  const cut = nl + 1 > from ? nl + 1 : from

  if (text.length - cut <= TAIL_LIMIT) return cut
  return forceCut(text, cut)
}

function forceCut(text: string, cut: number): number {
  const limit = Math.min(cut + TAIL_LIMIT, text.length)
  for (let i = cut + FORCE_CUT_FLOOR; i < limit; i += 1) {
    if (/\s/.test(text[i]!)) return i + 1
  }
  return limit
}

interface Entry {
  text: string
  live: boolean
  blocks: readonly TextBlock[]
  cut: number
}

export class TextStream {
  private readonly entries = new Map<string, Entry>()

  frame(id: string, text: string, live: boolean): TextFrame {
    const prev = this.entries.get(id)
    if (prev && prev.text === text && prev.live === live) {
      return { blocks: prev.blocks, cut: prev.cut, tail: text.slice(prev.cut) }
    }

    const appended = prev !== undefined && text.startsWith(prev.text)
    const blocks: TextBlock[] = appended ? prev.blocks.slice() : []
    let cut = appended ? prev.cut : 0

    if (live) {
      for (;;) {
        const next = stableTextCut(text, cut)
        if (next <= cut) break
        blocks.push({ id: `${id}#${blocks.length}`, text: text.slice(cut, next) })
        cut = next
      }
    } else if (cut < text.length) {
      blocks.push({ id: `${id}#${blocks.length}`, text: text.slice(cut) })
      cut = text.length
    }

    this.entries.set(id, { text, live, blocks, cut })
    return { blocks, cut, tail: text.slice(cut) }
  }

  forget(id: string): void {
    this.entries.delete(id)
  }

  reset(): void {
    this.entries.clear()
  }
}
