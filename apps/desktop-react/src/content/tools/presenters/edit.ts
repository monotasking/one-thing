import type { BlockModel } from '../../model/blocks'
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
    const add = changes?.additions
    const del = changes?.deletions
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
