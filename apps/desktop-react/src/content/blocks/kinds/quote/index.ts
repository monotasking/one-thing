import { registerBlock } from '../../registry'
import { Quote } from './Quote'

registerBlock({
  kind: 'quote',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Quote,
}, import.meta.hot)
