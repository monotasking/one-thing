import { createReadStream, promises as fs } from 'node:fs'
import { createInterface } from 'node:readline'
import type { HandleItem, HandleRow, HandleSource, HandleState } from './handle-source.js'

const SEGMENT_FIRST_LINE = /^\[这一段从第 (\d+) 行起;/

export function earlierFileOf(file: string): string {
  return `${file.replace(/\.log$/, '')}.earlier.log`
}

export function segmentFirstLine(startLine: number, earlierFile: string): string {
  return `[这一段从第 ${startLine} 行起;前面的在 ${earlierFile},再往前的没有留下]`
}

interface Segment {
  readonly file: string
  readonly start: number
  readonly marked: boolean
  readonly lines: number
}

export interface FileLinesOptions {
  readonly kind: string
  readonly defaultLimit: number
  readonly segmented: boolean
  readonly state?: (row: HandleRow) => HandleState | null
}

export function fileLinesSource(options: FileLinesOptions): HandleSource {
  const { kind, defaultLimit, segmented, state } = options
  const segmentsOf = (row: HandleRow): Promise<Segment[]> => segmentsIn(row.file === null ? [] : segmented ? [earlierFileOf(row.file), row.file] : [row.file])
  return {
    kind,
    unit: '行',
    defaultLimit,
    extent: async (row) => {
      const segments = await segmentsOf(row)
      if (segments.length === 0) return null
      const last = segments[segments.length - 1]
      return { first: segments[0].start, last: last.start + last.lines - 1 }
    },
    read: async (row, from, count) => {
      const items: HandleItem[] = []
      for (const segment of await segmentsOf(row)) {
        if (items.length >= count) break
        if (segment.start + segment.lines - 1 < from) continue
        await eachLine(segment.file, (text, index) => {
          if (segment.marked && index === 0) return true
          const number = segment.start + index - (segment.marked ? 1 : 0)
          if (number < from) return true
          items.push({ number, text })
          return items.length < count
        })
      }
      return items
    },
    ...(state === undefined ? {} : { state }),
  }
}

async function segmentsIn(files: readonly string[]): Promise<Segment[]> {
  const segments: Segment[] = []
  for (const file of files) {
    const segment = await segmentOf(file, segments.at(-1))
    if (segment !== null) segments.push(segment)
  }
  return segments
}

async function segmentOf(file: string, before: Segment | undefined): Promise<Segment | null> {
  const exists = await fs.stat(file).then((stat) => stat.isFile(), () => false)
  if (!exists) return null
  let firstLine: string | null = null
  let lines = 0
  await eachLine(file, (text, index) => {
    if (index === 0) firstLine = text
    lines += 1
    return true
  })
  const marked = firstLine === null ? null : SEGMENT_FIRST_LINE.exec(firstLine)
  const start = marked === null ? (before === undefined ? 1 : before.start + before.lines) : Number(marked[1])
  return { file, start, marked: marked !== null, lines: marked === null ? lines : lines - 1 }
}

async function eachLine(file: string, visit: (text: string, index: number) => boolean): Promise<void> {
  const stream = createReadStream(file, { encoding: 'utf8' })
  const reader = createInterface({ input: stream, crlfDelay: Infinity })
  let index = 0
  try {
    for await (const text of reader) {
      if (!visit(text, index)) break
      index += 1
    }
  } finally {
    reader.close()
    stream.destroy()
  }
}
