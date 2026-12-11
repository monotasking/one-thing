import { registerBlock } from '../../registry'
import { List } from './List'

registerBlock({
  kind: 'list',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: List,
}, import.meta.hot)
