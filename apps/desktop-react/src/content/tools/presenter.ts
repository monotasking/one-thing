import type { BlockModel } from '../model/blocks'
import type { ProjectedToolCall, ToolRowModel } from '../model/segments'
import { baseToolRow } from './row'
import { changesDiffBlock } from './presenters/edit'
import { readImageBlock } from './presenters/read'
import { toolOutputText } from './result'


export type { ProjectedToolCall }

export interface ToolPresenter {
  match(call: ProjectedToolCall): boolean
  row(call: ProjectedToolCall): ToolRowModel
  partial?(call: ProjectedToolCall): Partial<ToolRowModel>
  detail(call: ProjectedToolCall): BlockModel[]
  drawer?(call: ProjectedToolCall): 'content' | 'output' | undefined
}

const PRESENTERS: ToolPresenter[] = []

export function registerToolPresenter(presenter: ToolPresenter): void {
  PRESENTERS.push(presenter)
}

export function clearToolPresenters(): void {
  PRESENTERS.length = 0
}

export function resolveToolPresenter(call: ProjectedToolCall): ToolPresenter {
  for (const presenter of PRESENTERS) {
    if (presenter.match(call)) return presenter
  }
  return defaultToolPresenter
}

export const defaultToolPresenter: ToolPresenter = {
  match: () => true,
  row: (call) => baseToolRow(call),
  detail: (call) => {
    const diff = changesDiffBlock(call)
    const image = readImageBlock(call)
    const said = image ? toolOutputText(call) : undefined
    const output = objectOutputOf(call.result)
    const body: BlockModel[] =
      image
        ? [image, ...(said ? [{ kind: 'code', lang: null, source: said, closed: true } as const] : [])]
        : output === undefined
        ? [{ kind: 'source-fallback', reason: 'tool-default', source: stringifyToolPayload(call) }]
        : output === ''
          ? []
          : [{ kind: 'code', lang: null, source: output, closed: true }]
    return diff ? [diff, ...body] : body
  },
}

function objectOutputOf(result: unknown): string | undefined {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return undefined
  const output = (result as { output?: unknown }).output
  return typeof output === 'string' ? output : undefined
}

function stringifyToolPayload(call: ProjectedToolCall): string {
  const payload = {
    arguments: call.arguments,
    ...(call.result === undefined ? {} : { result: call.result }),
    ...(call.error === undefined ? {} : { error: call.error }),
  }
  try {
    return JSON.stringify(payload, null, 2)
  } catch (thrown) {
    return String(thrown)
  }
}
