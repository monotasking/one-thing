import type { BlockModel } from '../../../model/blocks'
import { SourceView } from '../../shell/SourceView'

type SourceFallbackModel = Extract<BlockModel, { kind: 'source-fallback' }>

export function SourceFallback({ model }: { model: SourceFallbackModel }) {
  return <SourceView source={model.source} />
}
