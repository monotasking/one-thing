import { createElement } from 'react'
import type { ProjectedMessage } from '../../../data/chat-view-types'
import { CompactSeam } from '../../CompactSeam'
import { parseCompactMarker } from '../../compact/marker'
import { registerSegment, type SegmentOf, type SegmentViewProps } from '../registry'

function claim(message: ProjectedMessage): SegmentOf<'compact'> | null {
  const marker = parseCompactMarker(message)
  return marker ? { kind: 'compact', marker } : null
}

function CompactView({ model, ctx }: SegmentViewProps<SegmentOf<'compact'>>) {
  return createElement(CompactSeam, { marker: model.marker, ctx })
}

registerSegment({
  kind: 'compact',
  claim,
  View: CompactView,
  geometry: { liveForm: 'fixed', settle: 'same-height', shrink: 'user-only' },
}, import.meta.hot)
