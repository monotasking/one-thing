import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import type { OpenedFile } from '../toolkit-opened-file.js'
import type { ToolContext } from '../toolkit-tool.js'

const HANDLE_PATH = /^#\S+$/
const READ_LINE_PREFIX = /^\s*\d+\t/
const LINES_LISTED = 8

interface Edit {
  readonly oldText: string
  readonly newText: string
}

interface EditArgs {
  readonly path: string
  readonly edits: readonly Edit[]
}

interface Placed extends Edit {
  readonly number: number
  readonly start: number
  readonly end: number
}

export class EditTool extends FileTool<EditArgs> {
  readonly id = 'edit'
  readonly textFile = 'toolkit/tools/toolkit-tool-edit.md'
  readonly inputSchema = {
    type: 'object',
    properties: {
      path: { type: 'string' },
      edits: {
        type: 'array',
        items: { type: 'object', properties: { oldText: { type: 'string' }, newText: { type: 'string' } }, required: ['oldText', 'newText'] },
      },
    },
    required: ['path', 'edits'],
  }
  protected readonly access = 'write'

  parse(args: unknown): EditArgs {
    const path = this.requireString(args, 'path')
    if (HANDLE_PATH.test(path)) throw this.argsError(`edit 只改文件;写给 ${path} 用 write`)
    const given = this.givenEdits(args)
    if (given.length === 0) throw this.argsError('edits 至少要有一处')
    return { path, edits: given.map((edit, index) => this.editOf(edit, index + 1)) }
  }

  private givenEdits(args: unknown): readonly unknown[] {
    const record = args as Record<string, unknown>
    if (record.edits === undefined && record.oldText !== undefined) return [record]
    const edits = typeof record.edits === 'string' ? this.parsedJson(record.edits) : record.edits
    if (Array.isArray(edits)) return edits
    if (typeof edits === 'object' && edits !== null) return [edits]
    throw this.argsError('edits 要是数组,每项是 { oldText, newText }')
  }

  private parsedJson(text: string): unknown {
    try {
      return JSON.parse(text)
    } catch {
      throw this.argsError('edits 要是数组,收到的字符串也不是合法的 JSON')
    }
  }

  private editOf(value: unknown, number: number): Edit {
    const { oldText, newText } = (value ?? {}) as Record<string, unknown>
    if (typeof oldText !== 'string' || typeof newText !== 'string') throw this.argsError(`第 ${number} 处的 oldText 与 newText 都要是字符串`)
    if (oldText === '') throw this.argsError(`第 ${number} 处的 oldText 是空的;新建文件或整份重写用 write`)
    const edit = { oldText: withLf(oldText), newText: withLf(newText) }
    if (edit.oldText === edit.newText) throw this.argsError(`第 ${number} 处的 oldText 与 newText 一样,没有要改的`)
    return edit
  }

  async run(args: EditArgs, ctx: ToolContext): Promise<ToolResultData> {
    const file = await ctx.sys.open(args.path, 'write')
    const original = await this.textOf(file, args.path, ctx)
    const text = withLf(original)
    const placed = args.edits.map((edit, index) => this.place(edit, index + 1, text, args.path, ctx)).sort((a, b) => a.start - b.start)
    placed.slice(1).forEach((edit, index) => {
      const before = placed[index]
      if (edit.start < before.end) throw new Error(ctx.text('result overlap', { first: before.number, second: edit.number }))
    })
    ctx.signal.throwIfAborted()
    await file.replace(applied(original, text, placed))
    return { text: ctx.text('result done', { path: args.path, count: placed.length, lines: changedLines(text, placed).join('、') }) }
  }

  private async textOf(file: OpenedFile, path: string, ctx: ToolContext): Promise<string> {
    const facts = await file.facts().catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') throw new Error(ctx.text('result missing', { path }))
      throw err
    })
    if (!facts.isFile) throw new Error(ctx.text('result not-file', { path }))
    const bytes = await file.bytes()
    if (bytes.includes(0)) throw new Error(ctx.text('result not-text', { path }))
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw new Error(ctx.text('result not-text', { path }))
    }
  }

  private place(edit: Edit, number: number, text: string, path: string, ctx: ToolContext): Placed {
    const found = occurrences(text, edit.oldText)
    if (found.length === 1) return { ...edit, number, start: found[0], end: found[0] + edit.oldText.length }
    if (found.length > 1) {
      const lines = found.slice(0, LINES_LISTED).map((at) => lineAt(text, at)).join('、')
      throw new Error(ctx.text('result repeated', { number, path, times: found.length, lines: found.length > LINES_LISTED ? `${lines}…` : lines }))
    }
    throw new Error([ctx.text('result not-found', { number, path }), ...hintFor(edit.oldText, text, ctx)].join('\n'))
  }
}

function withLf(text: string): string {
  return text.replaceAll('\r\n', '\n')
}

function occurrences(text: string, wanted: string): readonly number[] {
  const found: number[] = []
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) found.push(at)
  return found
}

function lineAt(text: string, offset: number): number {
  return lineBreaksIn(text.slice(0, offset)) + 1
}

function lineBreaksIn(text: string): number {
  return text.split('\n').length - 1
}

function hintFor(oldText: string, text: string, ctx: ToolContext): readonly string[] {
  const wanted = oldText.split('\n')
  if (wanted.every((line) => line === '' || READ_LINE_PREFIX.test(line))) return [ctx.text('result hint-line-numbers')]
  const loose = wanted.map(withoutSpaces)
  while (loose.length > 1 && loose[loose.length - 1] === '') loose.pop()
  if (loose.every((line) => line === '')) return []
  const lines = text.split('\n').map(withoutSpaces)
  const at = lines.findIndex((_line, index) => loose.every((line, offset) => lines[index + offset] === line))
  return at === -1 ? [] : [ctx.text('result hint-spaces', { from: at + 1, to: at + loose.length })]
}

function withoutSpaces(line: string): string {
  return line.replace(/\s+/g, '')
}

function applied(original: string, text: string, placed: readonly Placed[]): string {
  const breaks = [...original.matchAll(/\r\n/g)].map((match, index) => match.index - index)
  const crlf = breaks.length * 2 > lineBreaksIn(text)
  const originalOffset = (offset: number): number => offset + breaks.filter((at) => at < offset).length
  let out = ''
  let copied = 0
  for (const { start, end, newText } of placed) {
    out += original.slice(copied, originalOffset(start)) + (crlf ? newText.replaceAll('\n', '\r\n') : newText)
    copied = originalOffset(end)
  }
  return out + original.slice(copied)
}

function changedLines(text: string, placed: readonly Placed[]): readonly string[] {
  let shift = 0
  return placed.map(({ start, oldText, newText }) => {
    const from = lineAt(text, start) + shift
    const to = from + lineBreaksIn(newText.replace(/\n$/, ''))
    shift += lineBreaksIn(newText) - lineBreaksIn(oldText)
    return from === to ? String(from) : `${from}–${to}`
  })
}

export const editTool = new EditTool()
