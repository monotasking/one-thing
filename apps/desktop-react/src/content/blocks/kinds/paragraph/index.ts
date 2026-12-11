import { registerBlock } from '../../registry'
import { Paragraph } from './Paragraph'

registerBlock({
  kind: 'paragraph',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Paragraph,
}, import.meta.hot)
