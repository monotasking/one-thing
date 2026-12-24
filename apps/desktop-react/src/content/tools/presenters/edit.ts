import type { BlockModel, DiffLine } from '../../model/blocks'
import type { ProjectedToolCall } from '../../model/segments'
import type { ToolPresenter } from '../presenter'
import { parseUnifiedDiff } from '../../blocks/kinds/diff/parse'
import { baseToolRow, partialArgString } from '../row'
import {
  argString,
  basename,
  langFromPath,
  toolChanges,
  toolOutputText,
} from '../result'

export const editPresenter: ToolPresenter = {
  match: (call) => EDIT_TOOLS.has(call.toolName || call.toolId),
  drawer: () => 'content',

  row: (call) => {
    const path = filePath(call)
    const changes = toolChanges(call)
    const written = changes === undefined ? writtenDiff(call) : undefined
    const add = changes?.additions ?? written?.stat.add
    const del = changes?.deletions ?? written?.stat.del
    return baseToolRow(call, {
      icon: 'Pencil',
      workingLabel: { key: 'chat.tool.working.edit' },
      workingCountLabel: { key: 'chat.tool.count.edit' },
      workingSummaryLabel: { one: 'chat.tool.summary.edit.one', many: 'chat.tool.summary.edit.many' },
      ...(path ? { name: basename(path), title: { path } } : {}),
      ...(add !== undefined && del !== undefined && call.status === 'completed'
        ? { outcome: { key: 'chat.tool.diffStat', vars: { add, del } } as const }
        : {}),
    })
  },

  partial: (call) => {
    const path = partialArgString(call, 'path', 'filePath', 'file_path')
    return path ? { icon: 'Pencil', name: basename(path), title: { path } } : { icon: 'Pencil' }
  },

  detail: (call) => {
    const path = filePath(call)
    const written = (call.toolName || call.toolId) === 'write' ? argString(call, 'content') : undefined
    if (written !== undefined) {
      return [{ kind: 'code', lang: langFromPath(path), source: written, ...(path ? { file: path } : {}), closed: true }]
    }
    const changes = toolChanges(call)
    const blocks: BlockModel[] = []

    if (changes?.diff) {
      blocks.push(
        diffBlockOf({
          diff: changes.diff,
          path,
          additions: changes.additions,
          deletions: changes.deletions,
        }),
      )
      return blocks
    }

    const edited = call.status === 'completed' ? writtenDiff(call) : undefined
    if (edited) return [edited]

    const source = toolOutputText(call)
    if (source !== undefined) {
      blocks.push({
        kind: 'code',
        lang: langFromPath(path),
        source,
        ...(path ? { file: path } : {}),
        closed: true,
      })
    }
    return blocks
  },
}

const EDIT_TOOLS = new Set(['edit', 'write'])

type DiffBlock = Extract<BlockModel, { kind: 'diff' }>

function writtenDiff(call: ProjectedToolCall): DiffBlock | undefined {
  const { edits } = call.arguments
  if (!Array.isArray(edits)) return undefined
  const hunks = edits.flatMap((edit: unknown) => {
    const { oldText, newText } = (edit ?? {}) as Record<string, unknown>
    return typeof oldText === 'string' && typeof newText === 'string' ? [{ lines: changedLines(oldText, newText) }] : []
  })
  if (hunks.length === 0) return undefined
  const lines = hunks.flatMap((hunk) => hunk.lines)
  const path = filePath(call)
  return {
    kind: 'diff',
    ...(path ? { file: path } : {}),
    source: hunks.map((hunk) => hunk.lines.map(({ kind, text }) => `${DIFF_MARKS[kind]}${text}`).join('\n')).join('\n'),
    hunks,
    stat: { add: lines.filter(({ kind }) => kind === 'add').length, del: lines.filter(({ kind }) => kind === 'del').length },
  }
}

const DIFF_MARKS: Readonly<Record<DiffLine['kind'], string>> = { add: '+', del: '-', ctx: ' ' }

function changedLines(oldText: string, newText: string): DiffLine[] {
  const before = textLines(oldText)
  const after = textLines(newText)
  const most = Math.min(before.length, after.length)
  let head = 0
  while (head < most && before[head] === after[head]) head += 1
  let tail = 0
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1
  const kept = (text: string): DiffLine => ({ kind: 'ctx', text })
  return [
    ...before.slice(0, head).map(kept),
    ...before.slice(head, before.length - tail).map((text): DiffLine => ({ kind: 'del', text })),
    ...after.slice(head, after.length - tail).map((text): DiffLine => ({ kind: 'add', text })),
    ...before.slice(before.length - tail).map(kept),
  ]
}

function textLines(text: string): string[] {
  if (text === '') return []
  return text.replace(/\r?\n$/, '').split(/\r?\n/)
}

export function diffBlockOf(input: {
  diff: string
  path?: string
  additions?: number
  deletions?: number
}): BlockModel {
  const parsed = parseUnifiedDiff(input.diff)
  if (parsed) {
    const file = input.path ?? parsed.file
    return {
      kind: 'diff',
      ...parsed,
      ...(file ? { file } : {}),
      stat: {
        add: input.additions ?? parsed.stat.add,
        del: input.deletions ?? parsed.stat.del,
      },
    }
  }
  return { kind: 'code', lang: 'diff', source: input.diff, ...(input.path ? { file: input.path } : {}), closed: true }
}

export function changesDiffBlock(call: ProjectedToolCall): BlockModel | undefined {
  const changes = toolChanges(call)
  if (!changes?.diff) return undefined
  return diffBlockOf({
    diff: changes.diff,
    path: filePath(call),
    additions: changes.additions,
    deletions: changes.deletions,
  })
}

function filePath(call: ProjectedToolCall): string | undefined {
  return argString(call, 'path', 'filePath', 'file_path') ?? toolChanges(call)?.filePath
}
