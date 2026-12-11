import type { BlockModel } from '../../model/blocks'
import type { ProjectedToolCall, ToolRowModel } from '../../model/segments'
import { defaultToolPresenter, type ToolPresenter } from '../presenter'
import { toolKind } from '../result'
import { bashPresenter } from './bash'
import { changesDiffBlock, editPresenter } from './edit'
import { readPresenter } from './read'
import { webPresenter } from './web'

const KIND_PRESENTERS: Readonly<Record<string, ToolPresenter>> = {
  read: readPresenter,
  edit: editPresenter,
  delete: editPresenter,
  move: editPresenter,
  execute: bashPresenter,
  search: defaultToolPresenter,
  fetch: webPresenter,
  think: defaultToolPresenter,
  switch_mode: defaultToolPresenter,
  other: defaultToolPresenter,
}

export function presenterForKind(kind: string | undefined): ToolPresenter {
  return (kind !== undefined && Object.prototype.hasOwnProperty.call(KIND_PRESENTERS, kind) ? KIND_PRESENTERS[kind] : undefined)
    ?? defaultToolPresenter
}

export const kindPresenter: ToolPresenter = {
  match: (call) => toolKind(call) !== undefined,
  drawer: (call) => presenterForKind(toolKind(call)).drawer?.(call),

  row: (call) => agentRow(call, presenterForKind(toolKind(call)).row(call)),

  detail: (call) => withChanges(call, presenterForKind(toolKind(call)).detail(call)),
}

function agentRow(call: ProjectedToolCall, borrowed: ToolRowModel): ToolRowModel {
  const name = call.toolName || call.toolId
  const rest: ToolRowModel = { ...borrowed }
  delete rest.headLabel
  const moved = borrowed.name !== name ? borrowed.name : undefined
  return {
    ...rest,
    name,
    ...(rest.summary === undefined && moved ? { summary: moved } : {}),
  }
}

function withChanges(call: ProjectedToolCall, blocks: BlockModel[]): BlockModel[] {
  if (blocks.some((block) => block.kind === 'diff' || (block.kind === 'code' && block.lang === 'diff'))) return blocks
  const diff = changesDiffBlock(call)
  return diff ? [diff, ...blocks] : blocks
}
