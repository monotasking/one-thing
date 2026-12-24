import type { BlockModel } from '../../model/blocks'
import type { ProjectedToolCall } from '../../model/segments'
import type { ToolPresenter } from '../presenter'
import { baseToolRow, partialArgString } from '../row'
import { argString, basename, detailNumber, detailString, langFromPath, toolDetails, toolOutputText } from '../result'

export const readPresenter: ToolPresenter = {
  match: (call) => (call.toolName || call.toolId) === 'read',
  drawer: () => 'content',

  row: (call) => {
    const path = argString(call, 'path', 'filePath', 'file_path')
    const lines = toolDetails(call)?.isBinary === true ? undefined : detailNumber(call, 'lineCount')
    return baseToolRow(call, {
      icon: 'FileText',
      workingLabel: { key: 'chat.tool.working.read' },
      workingCountLabel: { key: 'chat.tool.count.read' },
      workingSummaryLabel: { one: 'chat.tool.summary.read.one', many: 'chat.tool.summary.read.many' },
      ...(path ? { name: basename(path), title: { path } } : {}),
      ...(lines !== undefined && call.status === 'completed'
        ? { outcome: { key: 'chat.tool.lines', vars: { n: lines } } as const }
        : {}),
    })
  },

  partial: (call) => {
    const path = partialArgString(call, 'path', 'filePath', 'file_path')
    return path ? { icon: 'FileText', name: basename(path), title: { path } } : { icon: 'FileText' }
  },

  detail: (call) => {
    const image = readImageBlock(call)
    if (image) return [image]
    const source = toolOutputText(call)
    if (source === undefined) return []
    const path = argString(call, 'path', 'filePath', 'file_path')
    return [
      {
        kind: 'code',
        lang: langFromPath(path),
        source,
        ...(path ? { file: path } : {}),
        closed: true,
        numbers: 'single',
      },
    ]
  },
}

export function readImageBlock(call: ProjectedToolCall): BlockModel | undefined {
  const attachment = imageAttachmentOf(call.result)
  const mimeType = attachment?.mimeType ?? detailString(call, 'mimeType')
  if (!attachment && !mimeType?.startsWith('image/')) return undefined
  const path = attachment?.path ?? detailString(call, 'path') ?? argString(call, 'path', 'filePath', 'file_path')
  const data = attachment?.data
  const url = data?.startsWith('data:') ? data
    : data && mimeType ? `data:${mimeType};base64,${data}`
    : path
  if (!url) return undefined
  return { kind: 'image', ref: { kind: 'url', url }, alt: path ? basename(path) : '' }
}

interface ImageAttachment {
  path?: string
  data?: string
  mimeType?: string
}

function imageAttachmentOf(result: unknown): ImageAttachment | undefined {
  if (!isRecord(result)) return undefined
  const parts = [
    ...(Array.isArray(result.attachments) ? result.attachments : []),
    ...(Array.isArray(result.content) ? result.content : []),
  ]
  for (const part of parts) {
    if (!isRecord(part) || part.type !== 'image') continue
    const data = typeof part.content === 'string' ? part.content : typeof part.data === 'string' ? part.data : undefined
    return {
      ...(typeof part.path === 'string' && part.path ? { path: part.path } : {}),
      ...(data && !/[\s[\]]/.test(data.slice(0, 200)) ? { data } : {}),
      ...(typeof part.mimeType === 'string' ? { mimeType: part.mimeType } : {}),
    }
  }
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
