import { registerBlock } from '../../registry'
import { Heading } from './Heading'

registerBlock({
  kind: 'heading',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Heading,
}, import.meta.hot)
