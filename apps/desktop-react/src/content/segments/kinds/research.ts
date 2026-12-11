import { createElement } from 'react'
import { presentResearchEpisode } from '../../research/episode'
import { ResearchSegment } from '../../research/ResearchSegment'
import { registerSegment, type NodeOf, type SegmentOf, type SegmentViewProps } from '../registry'

function produce(node: NodeOf<'research'>): SegmentOf<'research'> {
  return { kind: 'research', episode: presentResearchEpisode(node.calls) }
}

function ResearchView({ model, segmentKey, ctx }: SegmentViewProps<SegmentOf<'research'>>) {
  return createElement(ResearchSegment, { episode: model.episode, id: segmentKey, ctx })
}

registerSegment({
  kind: 'research',
  node: 'research',
  produce,
  View: ResearchView,
  geometry: { liveForm: 'grow', settle: 'same-height', shrink: 'user-only' },
}, import.meta.hot)
