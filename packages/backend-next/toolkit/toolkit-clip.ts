import type { TextValues } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'

export const TOOL_RESULT_INLINE_LIMIT_BYTES = 32 * 1024

export const CLIPPED_HEAD_BYTES = 8 * 1024

export function headAndTail(full: string, omittedLine: (omittedBytes: number) => string): string {
  const bytes = Buffer.from(full, 'utf8')
  if (bytes.length <= TOOL_RESULT_INLINE_LIMIT_BYTES) return full
  const reserved = Buffer.byteLength(omittedLine(bytes.length), 'utf8') + 2
  const head = bytes.subarray(0, CLIPPED_HEAD_BYTES).toString('utf8').replace(/�+$/, '')
  const tail = bytes.subarray(bytes.length - (TOOL_RESULT_INLINE_LIMIT_BYTES - CLIPPED_HEAD_BYTES - reserved)).toString('utf8').replace(/^�+/, '')
  return `${head}\n${omittedLine(bytes.length - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8'))}\n${tail}`
}

export interface ClipPlace {
  readonly save: () => Promise<string>
  readonly open: (file: string) => Promise<number>
  readonly phrase: (key: string, values: TextValues) => string
  readonly log: Logger
}

export async function clipToFile(text: string, place: ClipPlace): Promise<{ readonly text: string; readonly fullBytes?: number }> {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes <= TOOL_RESULT_INLINE_LIMIT_BYTES) return { text }
  const file = await place.save().catch((err: unknown) => {
    place.log.warn('full text could not be saved', { err })
    return null
  })
  const name = file === null ? null : await place.open(file).catch((err: unknown) => {
    place.log.warn('full text got no handle', { file, err })
    return null
  })
  const omittedLine = (omitted: number): string => {
    if (file === null) return place.phrase('clipped-unsaved', { bytes: omitted })
    return name === null ? place.phrase('clipped-file', { bytes: omitted, path: file }) : place.phrase('clipped', { bytes: omitted, name, path: file })
  }
  return { text: headAndTail(text, omittedLine), fullBytes: bytes }
}
