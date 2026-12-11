import { registerSegment, type NodeOf, type SegmentOf, type SegmentViewProps } from '../registry'

function produce(node: NodeOf<'image'>): SegmentOf<'image'> {
  return { kind: 'image', blob: node.blob }
}

function ImageView(_props: SegmentViewProps<SegmentOf<'image'>>) {
  return null
}

registerSegment({
  kind: 'image',
  node: 'image',
  produce,
  View: ImageView,
  geometry: { liveForm: 'reserve', settle: 'same-height', shrink: 'never' },
  prose: () => true,
}, import.meta.hot)
