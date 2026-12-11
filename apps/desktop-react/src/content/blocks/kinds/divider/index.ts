import { registerBlock } from '../../registry'
import { Divider } from './Divider'

registerBlock({
  kind: 'divider',
  presentation: 'flow',
  stream: { midway: 'hold', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Divider,
}, import.meta.hot)
