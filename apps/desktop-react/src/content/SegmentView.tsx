import { memo } from 'react'
import type { BlockCtx } from './blocks/registry'
import type { SegmentModel } from './model/segments'
import './segments'
import { resolveSegment } from './segments/registry'

export const SegmentView = memo(function SegmentView({
  segment,
  segmentKey: key,
  ctx,
}: {
  segment: SegmentModel
  segmentKey: string
  ctx: BlockCtx
}) {
  const def = resolveSegment(segment.kind)
  return <def.View model={segment} segmentKey={key} ctx={ctx} />
})
