import type { BlockModel } from '../model/blocks'
import type { SegmentModel } from '../model/segments'


export function segmentKey(messageId: string, index: number, segment: SegmentModel): string {
  return `${messageId}:${index}:${segment.kind}`
}

export function blockKey(
  segmentKeyValue: string,
  index: number,
  block: BlockModel,
  offset?: number,
  id?: string,
): string {
  if (id !== undefined) return `${segmentKeyValue}/${id}`
  return `${segmentKeyValue}/${offset ?? index}:${block.kind}`
}
