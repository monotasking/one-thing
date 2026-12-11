import { registerBlock } from '../../registry'
import { MathBlock } from './MathBlock'

registerBlock({
  kind: 'math',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: MathBlock,
}, import.meta.hot)
