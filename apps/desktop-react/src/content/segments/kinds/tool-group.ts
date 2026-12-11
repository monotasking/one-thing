import { createElement } from 'react'
import { presentToolCard } from '../../assemble/present'
import { toolCardFaceOf } from '../../tools/card-faces'
import { ToolCard } from '../../tools/ToolCard'
import { registerSegment, type NodeOf, type ProduceCtx, type SegmentOf, type SegmentViewProps } from '../registry'

function produce(node: NodeOf<'tool-group'>, ctx: ProduceCtx): SegmentOf<'tool-group'> {
  return {
    kind: 'tool-group',
    card: { ...presentToolCard(node.calls), running: ctx.live, thinking: ctx.thinking },
  }
}

function ToolGroupView({ model, ctx }: SegmentViewProps<SegmentOf<'tool-group'>>) {
  return createElement(toolCardFaceOf(model.card.face) ?? ToolCard, { card: model.card, ctx })
}

registerSegment({
  kind: 'tool-group',
  node: 'tool-group',
  produce,
  View: ToolGroupView,
  geometry: { liveForm: 'grow', settle: 'same-height', shrink: 'user-only' },
}, import.meta.hot)
