
export interface PartialJson {
  values: Record<string, unknown>
  openKey?: string
  openValue?: string
}

const EMPTY: PartialJson = { values: {} }

export function parsePartialJson(text: string): PartialJson {
  if (!text) return EMPTY
  const values: Record<string, unknown> = {}
  let i = 0

  const skipSpace = () => {
    while (i < text.length && /\s/.test(text[i])) i += 1
  }

  skipSpace()
  if (text[i] !== '{') return EMPTY
  i += 1

  for (;;) {
    skipSpace()
    if (i >= text.length) return { values }
    if (text[i] === '}') return { values }
    if (text[i] === ',') {
      i += 1
      continue
    }
    if (text[i] !== '"') return { values }

    const key = readString(text, i)
    if (!key.closed) return { values }
    i = key.next
    skipSpace()
    if (text[i] !== ':') return { values }
    i += 1
    skipSpace()
    if (i >= text.length) return { values }

    const ch = text[i]
    if (ch === '"') {
      const value = readString(text, i)
      if (!value.closed) {
        return { values, openKey: key.value, openValue: value.value }
      }
      values[key.value] = value.value
      i = value.next
      continue
    }

    if (ch === '{' || ch === '[') {
      const end = scanContainer(text, i)
      if (end < 0) return { values }
      try {
        values[key.value] = JSON.parse(text.slice(i, end)) as unknown
      } catch {
        return { values }
      }
      i = end
      continue
    }

    let j = i
    while (j < text.length && !/[,}\s]/.test(text[j])) j += 1
    if (j >= text.length) return { values }
    try {
      values[key.value] = JSON.parse(text.slice(i, j)) as unknown
    } catch {
      return { values }
    }
    i = j
  }
}

export function partialString(parsed: PartialJson, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = parsed.values[key]
    if (typeof value === 'string') return value
    if (parsed.openKey === key) return parsed.openValue ?? ''
  }
  return undefined
}

interface ReadString {
  value: string
  closed: boolean
  next: number
}

function readString(text: string, at: number): ReadString {
  let out = ''
  let i = at + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      if (i + 1 >= text.length) return { value: out, closed: false, next: i }
      const escaped = text[i + 1]
      if (escaped === 'u') {
        if (i + 6 > text.length) return { value: out, closed: false, next: i }
        const code = Number.parseInt(text.slice(i + 2, i + 6), 16)
        out += Number.isNaN(code) ? '' : String.fromCharCode(code)
        i += 6
        continue
      }
      out += ESCAPES[escaped] ?? escaped
      i += 2
      continue
    }
    if (ch === '"') return { value: out, closed: true, next: i + 1 }
    out += ch
    i += 1
  }
  return { value: out, closed: false, next: i }
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
}

function scanContainer(text: string, at: number): number {
  let depth = 0
  let i = at
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      const read = readString(text, i)
      if (!read.closed) return -1
      i = read.next
      continue
    }
    if (ch === '{' || ch === '[') depth += 1
    else if (ch === '}' || ch === ']') {
      depth -= 1
      if (depth === 0) return i + 1
    }
    i += 1
  }
  return -1
}
